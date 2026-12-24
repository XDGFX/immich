# Photo quality models for memory cards

> Is there a recent open-weight model that could rank a whole photo library, and should memory cards use one?

Checked 2026-12-24. Licences are as the weights' own pages gave them that day.

## The short answer

**Not needed.** A weighted set of 24 texts, compared with the SigLIP2 embeddings the server already holds, sorts photos for memories better
than the quality models small enough to try. It ranks every photo without reading an image or storing a score. How it works is in
[memories.md](../reference/memories.md).

These models judge how a picture is made. A sharp photo of an engine part scores well, and a slightly soft one of a family dinner doesn't.
Memories need the opposite.

## Measured

480 photos from one library, marked good, ordinary or poor for a memory by one person before any scores were seen. The figure is how often the better
photo of a pair scores higher; chance is 50%.

| Scorer | Photos | Good v poor | Good v ordinary |
|---|---|---|---|
| **24 weighted texts on SigLIP2 (used)** | 118, not used for fitting | 98.6% | 88.2% |
| Plain good and bad texts on SigLIP2, nothing fitted | 480 | 97.6% | 77.2% |
| Qwen3.5-4B, asked how good a keepsake the photo is | 150, stopped early | 98.6% | 78.5% |
| Aesthetic Predictor V2.5 | 480 | 86.7% | 73.4% |
| A scorer fitted to the user's 131 favourites with embeddings | 480 | 83.6% | 59.7% |
| Q-ReAlign-Mini, aesthetics | 480 | 76.3% | 64.7% |
| Q-ReAlign-Mini, quality | 480 | 65.1% | 61.3% |

The rows cover different photos, so small gaps between them mean little. A general vision model with a plain question came closest, at 1.9 s a photo
on an M-series Mac: about a day for 44,000 photos, and every image would have to be read.

## Models looked at

| Model | Released | Weights' licence | Size | Verdict |
|---|---|---|---|---|
| [Q-ReAlign](https://github.com/Q-Future/Q-ReAlign) Mini, Lite, Pro | June 2026 | Apache-2.0 | 0.8B, 4B, 9B; Mini is 2.2 GB | Mini tried, see above |
| [ERNIE-Image-Aes](https://huggingface.co/baidu/ERNIE-Image-Aes) | May 2026 | Apache-2.0 | 8B, 15.9 GB | Closest in aim, as it tries not to overrate casual snapshots. Too large to try here |
| [PortraitAes](https://huggingface.co/Junzou/PortraitAes) | October 2026 | Apache-2.0 | 18.9 GB | Portraits only |
| [ArtiMuse](https://huggingface.co/Thunderbolt215215/ArtiMuse) | | Apache-2.0; [code](https://github.com/thunderbolt215/ArtiMuse) has none | 15.9 GB | Too large |
| [FGAesQ](https://huggingface.co/yzc002/FGAesQ) | 2026 | none given | CLIP B/16 | No licence |
| [PRAC](https://huggingface.co/yzc002/PRAC) | | none given; code MIT | 40 MB on a 2B model | No licence |
| [ScoreLens](https://arxiv.org/abs/2612.18041) | December 2026 | | 11M and 358M parameters | No weights found yet. Worth another look |

Older baselines: Aesthetic Predictor V2.5 is AGPL-3.0; Q-Align's code is non-commercial; the MUSIQ and TOPIQ weights in pyiqa are CC-BY-NC-SA.
