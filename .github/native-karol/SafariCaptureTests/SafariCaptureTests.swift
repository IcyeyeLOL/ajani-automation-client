import UIKit
import XCTest

final class SafariCaptureTests: XCTestCase {
    @MainActor
    func testKarolClientVideo() {
        continueAfterFailure = false
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        for label in ["Continue", "Start Browsing"] {
            let button = safari.buttons[label].firstMatch
            if button.exists && button.isHittable { button.tap() }
        }

        let web = safari.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30), "Safari did not display the website")
        let karol = web.buttons.matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Play Karol")
        ).firstMatch
        let deadline = Date(timeIntervalSinceNow: 65)
        let screen = safari.frame
        var attempts = 0
        while Date() < deadline && !isCentered(karol, in: screen) {
            if !karol.exists || !verticalCenter(karol.frame, in: screen) {
                if attempts < 4 {
                    let from = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.76))
                    let to = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.52))
                    from.press(forDuration: 0.05, thenDragTo: to)
                    attempts += 1
                }
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
        }
        guard isCentered(karol, in: screen) else {
            capture("03-karol-poster-unavailable")
            XCTFail("Karol's video button did not become visible in Mobile Safari. \(web.debugDescription)")
            return
        }

        capture("03-karol-poster")
        let mediaFrame = karol.frame
        karol.tap()
        XCTAssertTrue(wait(seconds: 12) { !karol.exists }, "Tapping Karol's poster did not open the player")
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 2))
        let firstFrame = capture("04-karol-playing")
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 2))
        let nextFrame = capture("05-karol-playing-later")
        let changed = changedVideoPixels(firstFrame, nextFrame, videoFrame: mediaFrame, screenFrame: screen)
        XCTAssertGreaterThan(changed, 20, "Karol's video did not visibly advance")
        print("Karol video playback changed \(changed) sampled pixels in Mobile Safari.")

        let player = web.descendants(matching: .any).matching(
            NSPredicate(format: "label ==[c] %@", "Karol client testimonial video")
        ).firstMatch
        let controls = web.coordinate(withNormalizedOffset: CGVector(
            dx: (mediaFrame.midX - web.frame.minX) / web.frame.width,
            dy: (mediaFrame.minY + mediaFrame.height * 0.72 - web.frame.minY) / web.frame.height
        ))
        controls.tap()
        let timeline = safari.sliders.firstMatch
        if !timeline.waitForExistence(timeout: 5) {
            let fullscreen = safari.buttons.matching(
                NSPredicate(format: "label CONTAINS[c] %@", "Full Screen")
            ).firstMatch
            if fullscreen.exists && fullscreen.isHittable { fullscreen.tap() }
        }
        guard timeline.waitForExistence(timeout: 8), timeline.isHittable else {
            capture("06-native-controls-unavailable")
            XCTFail("The Safari player did not expose a seek slider. \(safari.debugDescription)")
            return
        }
        let beforeSeek = String(describing: timeline.value)
        timeline.adjust(toNormalizedSliderPosition: 0.62)
        XCTAssertTrue(wait(seconds: 8) { String(describing: timeline.value) != beforeSeek })
        capture("06-karol-seeked")
        print("Native player seek slider changed from \(beforeSeek) to \(String(describing: timeline.value)).")

        let captionMenu = safari.buttons.matching(
            NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "Subtitles", "Captions")
        ).firstMatch
        if !captionMenu.exists || !captionMenu.isHittable {
            if player.exists && player.isHittable { player.tap() } else { controls.tap() }
        }
        guard captionMenu.waitForExistence(timeout: 8), captionMenu.isHittable else {
            capture("07-caption-menu-unavailable")
            XCTFail("The Safari player did not expose caption options. \(safari.debugDescription)")
            return
        }
        captionMenu.tap()
        let english = safari.descendants(matching: .any).matching(
            NSPredicate(format: "label ==[c] %@", "English")
        ).firstMatch
        guard english.waitForExistence(timeout: 8), english.isHittable else {
            capture("07-english-option-unavailable")
            XCTFail("English captions were missing from the Safari player")
            return
        }
        capture("07-karol-caption-menu")
        english.tap()
        if timeline.exists && timeline.isHittable {
            timeline.adjust(toNormalizedSliderPosition: 0.012)
        }
        for index in 1...3 {
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
            capture("08-karol-english-captions-\(index)")
        }
    }

    @MainActor
    private func isCentered(_ element: XCUIElement, in screen: CGRect) -> Bool {
        return element.exists && element.isHittable &&
            abs(element.frame.midX - screen.midX) < screen.width * 0.2 &&
            verticalCenter(element.frame, in: screen)
    }

    private func verticalCenter(_ frame: CGRect, in screen: CGRect) -> Bool {
        return frame.midY > screen.height * 0.22 && frame.midY < screen.height * 0.77
    }

    @MainActor
    private func wait(seconds: TimeInterval, condition: () -> Bool) -> Bool {
        let deadline = Date(timeIntervalSinceNow: seconds)
        while Date() < deadline {
            if condition() { return true }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.3))
        }
        return false
    }

    @MainActor @discardableResult
    private func capture(_ name: String) -> UIImage {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return screenshot.image
    }

    private func changedVideoPixels(_ first: UIImage, _ second: UIImage, videoFrame: CGRect, screenFrame: CGRect) -> Int {
        let sample = videoFrame.insetBy(dx: videoFrame.width * 0.22, dy: videoFrame.height * 0.32)
        func pixels(_ image: UIImage) -> [UInt8] {
            guard let source = image.cgImage else { return [] }
            let sx = CGFloat(source.width) / screenFrame.width
            let sy = CGFloat(source.height) / screenFrame.height
            let area = CGRect(x: sample.minX * sx, y: sample.minY * sy, width: sample.width * sx, height: sample.height * sy)
            guard let crop = source.cropping(to: area) else { return [] }
            var result = [UInt8](repeating: 0, count: 48 * 32 * 4)
            result.withUnsafeMutableBytes { buffer in
                let context = CGContext(data: buffer.baseAddress, width: 48, height: 32,
                    bitsPerComponent: 8, bytesPerRow: 48 * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
                context?.draw(crop, in: CGRect(x: 0, y: 0, width: 48, height: 32))
            }
            return result
        }
        return zip(pixels(first), pixels(second)).filter { abs(Int($0.0) - Int($0.1)) > 24 }.count
    }
}
