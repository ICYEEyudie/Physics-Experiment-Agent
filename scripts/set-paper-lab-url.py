"""Write the clickable laboratory link for the deployed manuscript."""
import argparse
from pathlib import Path
import re


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="Published HTTPS site root from GitHub Pages")
    parser.add_argument("tex_file", type=Path, help="Path to the lab-access.tex input")
    args = parser.parse_args()
    root = args.url.rstrip("/") + "/"
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+/[a-zA-Z0-9._/-]*", root):
        parser.error("Expected an HTTPS site root with a simple repository path.")

    args.tex_file.write_text(
        r"\newcommand{\LabAccess}{\href{\detokenize{"
        + root
        + r"}}{Open the 3D laboratory and the four study comparisons.}}"
        + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
