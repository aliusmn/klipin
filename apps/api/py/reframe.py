"""
Speaker-following crop for vertical clips (auto-reframe).

Samples the clip a few times per second, finds faces (OpenCV Haar cascades, bundled with opencv-python-headless,
so nothing is downloaded at runtime), guesses who is speaking from mouth-area motion, and plans a crop window
that follows that person: a hard cut when the speaker changes or the shot changes, a slow pan otherwise.

Usage: reframe.py --input FILE --start SEC --duration SEC --crop-width FRACTION
Prints JSON: {"keyframes": [[t, left, jump], ...]}
  t      seconds from the clip start
  left   left edge of the crop window as a fraction of the frame width (0 .. 1 - crop-width)
  jump   1 when the window jumps there (speaker or shot change), 0 when it pans there from the previous keyframe
"""

import argparse
import json

import cv2
import numpy as np

SAMPLE_FPS = 5
ANALYSIS_WIDTH = 480
# New shot between two samples: the colour histograms stop matching, or the picture as a whole changes a lot.
# Measured on the raw frame: an equalised grey histogram is nearly flat, so its correlation is noise.
SHOT_CHANGE_CORREL = 0.7
SHOT_CHANGE_DIFF = 0.18  # mean absolute difference of small grey thumbnails, 0..1
ACTIVITY_EMA = 0.35
SWITCH_RATIO = 1.6  # another face must move its mouth this much more than the current speaker...
SWITCH_HOLD = 0.8  # ...for this long (seconds)...
MIN_SHOT = 1.5  # ...and the current framing must have lasted at least this long
LOST_AFTER = 1.0  # the speaker's face is gone for this long -> pick another one
PAN_RATE = 0.25  # fraction of the remaining distance the window moves per sample while panning
EMIT_EPS = 0.002


def detect_faces(gray, cascades):
    h, w = gray.shape
    min_size = (max(24, w // 20), max(24, w // 20))
    boxes = []
    for cascade, flip in cascades:
        img = cv2.flip(gray, 1) if flip else gray
        for (x, y, bw, bh) in cascade.detectMultiScale(img, scaleFactor=1.1, minNeighbors=5, minSize=min_size):
            if flip:
                x = w - x - bw
            boxes.append((x, y, bw, bh))
    # Merge duplicates (frontal and profile cascades often find the same face).
    merged = []
    for b in sorted(boxes, key=lambda b: -b[2] * b[3]):
        cx, cy = b[0] + b[2] / 2, b[1] + b[3] / 2
        if all(abs(cx - (m[0] + m[2] / 2)) > m[2] / 2 or abs(cy - (m[1] + m[3] / 2)) > m[3] / 2 for m in merged):
            merged.append(b)
    return merged


def mouth_motion(gray, prev, box):
    x, y, bw, bh = box
    y0, y1 = y + int(bh * 0.6), min(gray.shape[0], y + bh)
    x0, x1 = x + int(bw * 0.2), x + int(bw * 0.8)
    if prev is None or y1 <= y0 or x1 <= x0:
        return 0.0
    return float(np.mean(cv2.absdiff(gray[y0:y1, x0:x1], prev[y0:y1, x0:x1]))) / 255.0


def frame_signature(frame):
    """Colour histogram and a tiny grey thumbnail, compared between samples to find shot changes."""
    hsv = cv2.cvtColor(cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV)
    hist = cv2.normalize(cv2.calcHist([hsv], [0, 1], None, [16, 8], [0, 180, 0, 256]), None).flatten()
    thumb = cv2.cvtColor(cv2.resize(frame, (64, 36), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
    return hist, thumb


def is_shot_change(prev, cur):
    if prev is None:
        return False
    correl = cv2.compareHist(prev[0], cur[0], cv2.HISTCMP_CORREL)
    diff = float(np.mean(np.abs(cur[1] - prev[1]))) / 255.0
    return correl < SHOT_CHANGE_CORREL or diff > SHOT_CHANGE_DIFF


def sample(path, start, duration):
    """Faces per sampled frame: [(t, shot_change, [(center_x 0..1, width 0..1, mouth_motion)])]."""
    cascades = [
        (cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml"), False),
        (cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml"), False),
        (cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml"), True),
    ]
    cap = cv2.VideoCapture(path)
    cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
    out = []
    prev_gray = prev_sig = None
    next_t = 0.0
    while True:
        if not cap.grab():
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000 - start
        if t > duration:
            break
        if t < next_t:
            continue
        next_t = t + 1 / SAMPLE_FPS
        ok, frame = cap.retrieve()
        if not ok:
            break
        h, w = frame.shape[:2]
        small = cv2.resize(frame, (ANALYSIS_WIDTH, max(1, round(h * ANALYSIS_WIDTH / w))))
        gray = cv2.equalizeHist(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY))
        sig = frame_signature(frame)
        cut = is_shot_change(prev_sig, sig)
        faces = [
            ((x + bw / 2) / ANALYSIS_WIDTH, bw / ANALYSIS_WIDTH, 0.0 if cut else mouth_motion(gray, prev_gray, (x, y, bw, bh)))
            for (x, y, bw, bh) in detect_faces(gray, cascades)
        ]
        out.append((max(0.0, t), cut, faces))
        prev_gray, prev_sig = gray, sig
    cap.release()
    return out


def plan(samples, crop_w):
    tracks = []  # {"cx", "w", "act", "seen", "lead_since"}
    speaker = None
    cam = 0.5
    last_switch = -1e9
    keyframes = []

    def emit(t, jump):
        if jump:
            # A cut can be placed back in time (see the speaker switch below): drop the old framing after it.
            while keyframes and keyframes[-1][0] > t:
                keyframes.pop()
        left = min(max(cam - crop_w / 2, 0.0), 1.0 - crop_w)
        # Only actual moves are written; a "jump" to where the window already is changes nothing.
        if not keyframes or abs(keyframes[-1][1] - left) > EMIT_EPS:
            keyframes.append([round(t, 3), round(left, 4), 1 if jump or not keyframes else 0])

    for t, cut, faces in samples:
        if cut:
            tracks, speaker = [], None
        for cx, fw, motion in faces:
            near = [tr for tr in tracks if abs(tr["cx"] - cx) < max(tr["w"], fw) * 0.75]
            tr = min(near, key=lambda tr: abs(tr["cx"] - cx)) if near else None
            if tr is None:
                tr = {"cx": cx, "w": fw, "act": motion, "seen": t, "lead_since": None}
                tracks.append(tr)
            tr["cx"] += (cx - tr["cx"]) * 0.5
            tr["w"] = fw
            tr["act"] += (motion - tr["act"]) * ACTIVITY_EMA
            tr["seen"] = t
        tracks = [tr for tr in tracks if t - tr["seen"] <= LOST_AFTER]

        jump = cut
        cut_at = t
        if tracks:
            visible = [tr for tr in tracks if tr["seen"] == t] or tracks
            loudest = max(visible, key=lambda tr: tr["act"])
            if not any(tr is speaker for tr in tracks):
                # New shot or the speaker left: start on the most active face, or the biggest one.
                speaker = loudest if loudest["act"] > 0 else max(visible, key=lambda tr: tr["w"])
                jump, last_switch = True, t
            else:
                # Another face takes over only after it has clearly been the most active one for a while.
                challenger = loudest if loudest is not speaker and loudest["act"] > speaker["act"] * SWITCH_RATIO else None
                for tr in tracks:
                    if tr is not challenger:
                        tr["lead_since"] = None
                if challenger is not None:
                    if challenger["lead_since"] is None:
                        challenger["lead_since"] = t
                    # The analysis is offline, so the cut goes back to when this face took the lead, not when
                    # we became sure of it; it still never shortens the previous framing below MIN_SHOT.
                    switch_at = max(challenger["lead_since"], last_switch + MIN_SHOT)
                    if t - challenger["lead_since"] >= SWITCH_HOLD and switch_at <= t:
                        speaker, jump, last_switch, cut_at = challenger, True, switch_at, switch_at
                        challenger["lead_since"] = None

        if speaker is not None:
            target = speaker["cx"]
            if jump:
                cam = target
            elif abs(target - cam) > crop_w * 0.15:
                cam += (target - cam) * PAN_RATE
        emit(cut_at, jump)

    if not keyframes:
        keyframes.append([0.0, round((1.0 - crop_w) / 2, 4), 1])
    keyframes[0][0] = 0.0
    return keyframes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--start", type=float, required=True)
    ap.add_argument("--duration", type=float, required=True)
    ap.add_argument("--crop-width", type=float, required=True)
    a = ap.parse_args()
    crop_w = min(max(a.crop_width, 0.05), 1.0)
    print(json.dumps({"keyframes": plan(sample(a.input, a.start, a.duration), crop_w)}))


if __name__ == "__main__":
    main()
