#!/usr/bin/env swift

/**
 * Mac Accelerometer Reader
 * Reads the built-in accelerometer (Sudden Motion Sensor) via IOKit
 * and outputs JSON to stdout for the Python server to consume.
 *
 * Works on Intel Macs with SMS and Apple Silicon Macs with motion coprocessor.
 */

import Foundation
import IOKit

// MARK: - SMS (Sudden Motion Sensor) Reader

struct AccelerometerData {
    var x: Double
    var y: Double
    var z: Double
}

class SMSReader {
    private var connection: io_connect_t = 0
    private var isConnected = false

    // Known SMS kernel function indices
    private let kSMSFunction: UInt32 = 5

    init() {
        connect()
    }

    deinit {
        disconnect()
    }

    func connect() {
        let sensorNames = [
            "SMCMotionSensor",
            "IOI2CMotionSensor",
            "IOHWSensor"
        ]

        for name in sensorNames {
            guard let matching = IOServiceMatching(name) else { continue }
            let service = IOServiceGetMatchingService(kIOMainPortDefault, matching)

            if service != 0 {
                let result = IOServiceOpen(service, mach_task_self_, 0, &connection)
                IOObjectRelease(service)

                if result == KERN_SUCCESS {
                    isConnected = true
                    return
                }
            }
        }

        // Try HID approach for Apple Silicon
        connectViaHID()
    }

    private func connectViaHID() {
        guard let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone)) else {
            return
        }

        // Look for accelerometer HID devices
        let matching: [String: Any] = [
            kIOHIDDeviceUsagePageKey as String: 0x20,  // Sensor page
            kIOHIDDeviceUsageKey as String: 0x73       // Accelerometer 3D
        ]

        IOHIDManagerSetDeviceMatching(manager, matching as CFDictionary)
        IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone))

        if let devices = IOHIDManagerCopyDevices(manager) as? Set<IOHIDDevice>, !devices.isEmpty {
            isConnected = true
        }
    }

    func disconnect() {
        if isConnected && connection != 0 {
            IOServiceClose(connection)
        }
        isConnected = false
    }

    func read() -> AccelerometerData? {
        guard isConnected else { return nil }

        var outputSize: Int = 40
        var output = [UInt8](repeating: 0, count: 40)

        let result = IOConnectCallStructMethod(
            connection,
            kSMSFunction,
            nil, 0,
            &output, &outputSize
        )

        guard result == KERN_SUCCESS, outputSize >= 6 else { return nil }

        // Parse raw accelerometer values (little-endian Int16)
        let rawX = Int16(output[0]) | (Int16(output[1]) << 8)
        let rawY = Int16(output[2]) | (Int16(output[3]) << 8)
        let rawZ = Int16(output[4]) | (Int16(output[5]) << 8)

        // Normalize to g-force (approximate calibration)
        return AccelerometerData(
            x: Double(rawX) / 256.0,
            y: Double(rawY) / 256.0,
            z: Double(rawZ) / 256.0
        )
    }
}

// MARK: - Main

let reader = SMSReader()
let interval: TimeInterval = 1.0 / 30.0  // 30 Hz

// Output JSON lines to stdout
while true {
    if let data = reader.read() {
        // Calculate tilt angles from accelerometer data
        let pitch = atan2(data.y, sqrt(data.x * data.x + data.z * data.z)) * 180.0 / .pi
        let roll = atan2(data.x, sqrt(data.y * data.y + data.z * data.z)) * 180.0 / .pi

        let json = """
        {"type":"accelerometer","x":\(String(format:"%.3f",data.x)),"y":\(String(format:"%.3f",pitch)),"z":\(String(format:"%.3f",data.z)),"roll":\(String(format:"%.3f",roll)),"pitch":\(String(format:"%.3f",pitch))}
        """
        print(json)
        fflush(stdout)
    } else {
        // If sensor not available, output error once and exit
        print("{\"type\":\"error\",\"message\":\"Accelerometer not available\"}")
        fflush(stdout)
        exit(1)
    }

    Thread.sleep(forTimeInterval: interval)
}
