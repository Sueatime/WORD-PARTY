# Malay word lists

`guesses-malay.txt` contains a broad set of Malaysian Malay candidates, including less common words and inflected forms. `answers-malay.txt` is a subset selected for everyday use and prepared for manual review.

Both lists use the same format as Word Party’s English lists. Each line contains one uppercase Rumi word made up of A–Z letters. Words are grouped by first letter, ordered from shortest to longest within each group, then alphabetized within each length. Entries with spaces or hyphens are omitted.

The entries are adapted from the surface forms in MALINDO Morph 2024 by Hiroki Nomoto, Hannah Choi, David Moeljadi, and Francis Bond. The source is licensed under CC BY 4.0. The surface forms were filtered for Malaysian Malay, uppercased, deduplicated, and sorted. [Project and attribution](https://github.com/matbahasa/MALINDO_Morph) · [Source TSV](https://github.com/matbahasa/MALINDO_Morph/blob/master/malindo_dic_2024.tsv) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Malaysian Malay Hunspell was used as a spelling check. Answer selection used word frequencies from Malay Lexicon Project 2 and Malay wordfreq, with Indonesian wordfreq used to screen out likely Indonesian-only entries. The review also removed obvious names and abbreviations, kept familiar short words, and excluded most forms with attached pronouns or particles from the answer list. Corpus frequency is an estimate of common usage, so some entries may still need judgment during review. [Hunspell-MS](https://github.com/SyafiqHadzir/hunspell-ms) · [Malay Lexicon Project 2](https://doi.org/10.17632/9sw6vyfw29.2) · [wordfreq](https://github.com/rspeer/wordfreq) · [Frequency tables](https://huggingface.co/datasets/vocabradar/wordfreq/tree/d031e53)
