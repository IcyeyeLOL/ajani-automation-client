import base64
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


DRIVER = "http://127.0.0.1:4021"
ORIGIN = "https://ajaniflow.com"
ASSET = "/videos/testimonials/karol-granker"
EVIDENCE = Path("evidence")
UDID = os.environ["KAROL_SIM_UDID"]
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"
CARD = "[data-proof-slide-index='2']"
PLAY = CARD + " button"
VIDEO = CARD + " video"


def request(path, data=None, method=None, timeout=45):
    query = Request(DRIVER + path, headers={"Content-Type": "application/json"},
                    data=None if data is None else json.dumps(data).encode(), method=method)
    try:
        with urlopen(query, timeout=timeout) as response:
            value = json.load(response)["value"]
    except HTTPError as error:
        raise RuntimeError(error.read().decode()) from error
    if isinstance(value, dict) and value.get("error"):
        raise RuntimeError(str(value))
    return value


def wait_for(description, check, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            print(description, flush=True)
            return result
        time.sleep(.35)
    raise AssertionError(description + " timed out")


caps = {
    "browserName": "Safari",
    "platformName": "iOS",
    "safari:useSimulator": True,
    "safari:deviceUDID": UDID,
}
session = request("/session", {"capabilities": {"alwaysMatch": caps}}, timeout=730)
path = "/session/" + session["sessionId"]


def js(script, *arguments):
    return request(path + "/execute/sync", {"script": script, "args": arguments})


def click(selector):
    match = request(path + "/element", {"using": "css selector", "value": selector})
    request(path + "/element/" + match[ELEMENT] + "/click", {})


def shot(name):
    try:
        subprocess.run(["xcrun", "simctl", "io", UDID, "screenshot", "--mask=black",
                        str(EVIDENCE / (name + ".png"))], timeout=25, check=True)
    except (subprocess.SubprocessError, OSError):
        png = request(path + "/screenshot")
        (EVIDENCE / (name + "-viewport.png")).write_bytes(base64.b64decode(png))


try:
    request(path + "/timeouts", {"pageLoad": 28000, "script": 10000})
    try:
        request(path + "/url", {"url": "https://www.youtube.com/generate_204"})
    except RuntimeError as error:
        message = str(error).lower()
        if not any(word in message for word in ("connect", "network", "cannot", "failed", "error page")):
            raise
        print("YouTube connection failed in iPhone Safari")
    else:
        blocked = js("return /safari can.t|could not connect|cannot connect|server is not responding/i.test(document.body.innerText)")
        assert blocked, "YouTube negative control was not blocked in Safari"
        print("YouTube connection failed in iPhone Safari")

    request(path + "/url", {"url": ORIGIN + "/#client-work"})
    identity = js("return {origin: location.origin, ua: navigator.userAgent, touch: navigator.maxTouchPoints}")
    assert identity["origin"] == ORIGIN and "iPhone" in identity["ua"] and "Safari" in identity["ua"]
    assert identity["touch"] > 0, identity
    print(identity)
    group = "[aria-label='Client proof carousel']"
    wait_for("Carousel started", lambda: js("""
        const group = document.querySelector(arguments[0]);
        if (!group) return false;
        group.scrollIntoView({ block: 'start' });
        return group.dataset.carouselState === 'playing';
    """, group))
    wait_for("Karol card reached", lambda: js("""
        return document.querySelector(arguments[0]).dataset.activeIndex === '2';
    """, group))
    click(group + " [aria-label='Pause client proof scroll']")
    js("document.querySelector(arguments[0]).scrollIntoView({block: 'center'})", PLAY)
    poster = wait_for("Same-origin poster decoded", lambda: js("""
        const button = document.querySelector(arguments[0]);
        const image = Array.from(button.querySelectorAll('img')).find(image => {
            const url = new URL(image.currentSrc || image.src);
            return image.naturalWidth > 0 && url.origin === location.origin
                && (url.pathname === arguments[1] || url.searchParams.get('url') === arguments[1]);
        });
        if (!image) return null;
        const {x, y, width, height} = button.getBoundingClientRect();
        const icon = button.querySelector('span[aria-hidden=true]').getBoundingClientRect();
        return {
            dx: Math.abs(x + width / 2 - icon.x - icon.width / 2),
            dy: Math.abs(y + height / 2 - icon.y - icon.height / 2),
        };
    """, PLAY, ASSET + "-poster.jpg"))
    assert poster["dx"] <= 1 and poster["dy"] <= 1, poster
    print("Play control center offsets", poster)
    shot("01-live-poster")
    click(PLAY + " span[aria-hidden=true]")
    wait_for("Centered touch started video", lambda: js("""
        const video = document.querySelector(arguments[0]);
        return video && video.controls && video.playsInline && !video.paused
            && video.currentTime > .5 && video.readyState >= 2;
    """, VIDEO))
    playback = js("""
        const video = document.querySelector(arguments[0]);
        return {source: video.currentSrc, duration: video.duration, frames: document.querySelectorAll('iframe[src*="youtube"]').length};
    """, VIDEO)
    assert playback["source"] == ORIGIN + ASSET + ".mp4", playback
    assert 184 < playback["duration"] < 186 and playback["frames"] == 0, playback
    print(playback)
    shot("02-live-playback")

    js("document.querySelector(arguments[0]).currentTime = 113;", VIDEO)
    wait_for("Playback resumed after seeking to 1:53", lambda: js("""
        const video = document.querySelector(arguments[0]);
        return !video.seeking && !video.paused && video.currentTime > 113.2 && video.readyState >= 2;
    """, VIDEO))
    shot("03-live-seek")
    js("""
        const video = document.querySelector(arguments[0]);
        video.pause();
        video.currentTime = 2;
        video.textTracks[0].mode = 'showing';
    """, VIDEO)
    caption = wait_for("English track activated and cue selected", lambda: js("""
        const video = document.querySelector(arguments[0]);
        const track = video.textTracks[0];
        const cue = track.activeCues && track.activeCues[0];
        if (video.seeking || track.mode !== 'showing' || !cue) return null;
        return {text: cue.text, language: track.language, label: track.label,
            source: video.querySelector('track').src};
    """, VIDEO))
    assert caption["language"] == "en" and caption["label"] == "English", caption
    assert caption["source"] == ORIGIN + ASSET + ".vtt" and "Hello, everyone" in caption["text"], caption
    print(caption)
    shot("04-live-english-captions")
except Exception:
    try:
        shot("00-last-screen")
    except Exception as error:
        print("Screenshot unavailable:", error)
    raise
finally:
    request(path, method="DELETE", timeout=25)
