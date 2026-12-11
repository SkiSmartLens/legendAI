"""{{TITLE}}: a small command line program.

Run it with:  python main.py --help
"""

import argparse
import sys


def parse_args(argv):
    parser = argparse.ArgumentParser(description="{{TITLE}}")
    parser.add_argument("names", nargs="*", help="who to greet")
    parser.add_argument("--shout", action="store_true", help="greet in capital letters")
    return parser.parse_args(argv)


def greet(name, shout=False):
    text = f"Hello, {name}!"
    return text.upper() if shout else text


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    for name in args.names or ["world"]:
        print(greet(name, args.shout))
    return 0


if __name__ == "__main__":
    sys.exit(main())
