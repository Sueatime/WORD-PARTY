"""Regenerate the backup prompts after editing words.txt with python3 SpellingBee/build_voice.py.

Requires FFmpeg with the flite filter and libmp3lame. The browser uses the
MP3 for the current difficulty. Each prompt takes three seconds in list order.
"""

from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys

FOLDER = Path(__file__).parent
RATE = 16000
CLIP_BYTES = RATE * 3 * 2  # three seconds of mono 16-bit PCM
FFMPEG = ["ffmpeg", "-loglevel", "error"]


def render(word):
    if not word.isascii() or not word.islower() or not word.isalpha():
        raise ValueError(f"Expected a lowercase English word, got {word!r}")
    pcm = subprocess.check_output(FFMPEG + [
        "-f", "lavfi", "-i", f"flite=text='The word is, {word}.':voice=slt",
        "-ar", str(RATE), "-f", "s16le", "-",
    ])
    samples = array("h", pcm)
    if sys.byteorder == "big":
        samples.byteswap()
    peak = max(map(abs, samples), default=0)
    if not peak or len(pcm) > CLIP_BYTES:
        raise ValueError(f"Missing or oversized audio for {word}")
    normalized = array("h", (round(sample * 29000 / peak) for sample in samples))
    if sys.byteorder == "big":
        normalized.byteswap()
    return normalized.tobytes().ljust(CLIP_BYTES, b"\0")


if __name__ == "__main__":
    groups = (FOLDER / "words.txt").read_text().strip().split("\n\n")
    if len(groups) != 5:
        raise ValueError("Expected five difficulty levels separated by blank lines")
    seen = set()
    for level, group in enumerate(groups, 1):
        words = []
        for line in group.splitlines():
            word, part, definition = line.split("|")
            if word in seen or word == "join" or word in definition.lower() or not (part and definition):
                raise ValueError(f"Check the word and clue for {word}")
            seen.add(word)
            words.append(word)
        with ThreadPoolExecutor(4) as pool:
            audio = b"".join(pool.map(render, words))
        subprocess.run(FFMPEG + [
            "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
            "-c:a", "libmp3lame", "-q:a", "3", "-y", str(FOLDER / f"words-{level}.mp3"),
        ], input=audio, check=True)
