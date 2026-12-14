"""Regenerate vectors.bin after word list changes. Requires Python 3 and NumPy.

Run python3 Secret/build_vectors.py /path/to/glove-wiki-gigaword-100.gz
Source: GloVe 6B (Pennington, Socher and Manning, 2014), via Gensim, PDDL.
https://github.com/RaRe-Technologies/gensim-data/releases/download/glove-wiki-gigaword-100/glove-wiki-gigaword-100.gz
"""
import gzip
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent


def normalize(vectors):
    lengths = np.linalg.norm(vectors, axis=-1, keepdims=True)
    return vectors / np.maximum(lengths, 1e-8)


def roots(word):
    endings = {
        'ies': 'y', 'es': '', 's': '', 'ing': '', 'ed': '', 'ly': '',
        'ers': '', 'er': '', 'ness': '', 'less': '', 'ful': '', 'ment': '',
        'able': '', 'al': '', 'ic': '', 'ism': '', 'ist': '', 'ity': '', 'ish': '',
    }
    for ending, replacement in endings.items():
        if word.endswith(ending):
            stem = word[:-len(ending)]
            yield stem + replacement
            if ending in ('ing', 'ed', 'able'):
                yield stem + 'e'
    for prefix in ('un', 're', 'over', 'pre', 'mis', 'non', 'anti', 'dis', 'under', 'out'):
        if word.startswith(prefix):
            yield word[len(prefix):]


def fragments(word):
    padded = '<' + word + '>'
    for size in range(3, 7):
        for start in range(len(padded) - size + 1):
            yield padded[start:start + size]


def estimate(word, known, vectors, index):
    # Shorter vectors give uncertain estimates less weight in the dot product.
    for root in roots(word):
        if len(root) >= 4 and root in known:
            return vectors[known[root]] * 0.58
    for split in range(4, len(word) - 3):
        left, right = word[:split], word[split:]
        if left in known and right in known:
            return normalize(vectors[known[left]] + vectors[known[right]]) * 0.7

    neighbors = Counter()
    for fragment in fragments(word):
        matches = index.get(fragment)
        if matches and len(matches) <= 120:
            weight = (len(fragment) - 2) ** 2 / len(matches) ** 0.5
            for row in matches:
                neighbors[row] += weight
    if not neighbors:
        raise ValueError(f'Provide related words for {word}')
    rows, weights = zip(*neighbors.most_common(12))
    return normalize(np.average(vectors[list(rows)], axis=0, weights=weights)) * 0.45


def build(source):
    page = (HERE / 'index.html').read_text()
    topic_data = page.split('const TOPICS=[')[1].split('].map')[0]
    topics = [line.split() for line in re.findall(r'"([a-z ]+)"', topic_data)]
    extra = page.split('const EXTRA="')[1].split('"')[0].split()
    built_in = set(extra).union(*topics)
    guesses = (HERE.parent / 'guesses.txt').read_text().lower().split()
    # Secret Word already accepts simple plurals of built-in guesses as aliases.
    words = sorted(w for w in built_in.union(guesses)
                   if w in built_in or not (w.endswith('s') and w[:-1] in built_in))
    rows = {word: i for i, word in enumerate(words)}
    vectors = np.zeros((len(words), 100), dtype=np.float32)
    with gzip.open(source, 'rt') as stream:
        if stream.readline().split() != ['400000', '100']:
            raise ValueError('Expected GloVe 6B 100-dimensional vectors')
        for line in stream:
            word, _, data = line.partition(' ')
            if word in rows:
                vectors[rows[word]] = np.fromstring(data, sep=' ', dtype=np.float32)

    # Reduce directions shared across most words, then emphasize the game's senses.
    axes = np.linalg.svd(vectors.T @ vectors)[0][:, :3]
    vectors = normalize(vectors - 0.7 * (vectors @ axes) @ axes.T)
    missing = {
        'emoji': 'icon smiley message chat', 'selfie': 'photo camera portrait snapshot',
        'smores': 'marshmallow chocolate campfire cracker', 'flipflops': 'sandals shoes slippers beach',
        'agcy': 'agency', 'impv': 'imperative',
    }
    for word, related in missing.items():
        vectors[rows[word]] = normalize(sum(vectors[rows[r]] for r in related.split()))

    known = {words[i]: i for i in np.flatnonzero(vectors.any(axis=1))}
    index = defaultdict(list)
    for word, row in known.items():
        for fragment in fragments(word):
            index[fragment].append(row)
    for word, row in rows.items():
        if word not in known:
            vectors[row] = estimate(word, known, vectors, index)

    weighted = vectors.copy()
    for word in set().union(*topics):
        related = [rows[w] for topic in topics if word in topic for w in topic if w != word]
        context = normalize(vectors[related].sum(axis=0))
        weighted[rows[word]] = normalize(vectors[rows[word]] + 0.32 * context)

    # Store two 4-bit coordinates per byte behind the matching vocabulary.
    values = np.clip(np.floor(weighted * 25) + 8, 0, 15).astype('uint8')
    packed = (values[:, ::2] << 4) | values[:, 1::2]
    with (HERE / 'vectors.bin').open('wb') as output:
        output.write((' '.join(words) + '\n').encode('ascii'))
        output.write(packed.tobytes())


if __name__ == '__main__':
    build(sys.argv[1])
