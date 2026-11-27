"""One-command rebuild.

  python train.py              rebuild the serving artifacts (about 10 s)   -> artifacts/serving/
  python train.py --evaluate   re-run the full offline experiment first      (about 3 min) -> artifacts/experiments.json
                               (this also re-selects hyperparameters on the validation split)

v1 behaviour (single 80/20 split, no tuning) is preserved in legacy/train_v1.py.
"""
import argparse
from recsys import build, experiment

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--evaluate", action="store_true", help="run the offline experiments before building")
    args = ap.parse_args()
    if args.evaluate:
        experiment.main()
    build.main()
