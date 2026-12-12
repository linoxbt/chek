"""Fails if any Move struct has more fields than Sui allows (32). `sui move build` and `sui move test` don't
catch this; only the on-chain verifier does, at publish time."""
import pathlib, re, sys

LIMIT = 32
bad = []
for path in pathlib.Path(__file__).parent.glob("*/sources/*.move"):
    for m in re.finditer(r"^public struct (\w+)[^{\n]*\{\n(.*?)^\}", path.read_text(), re.S | re.M):
        n = len(re.findall(r"^\s+\w+\s*:", m.group(2), re.M))
        if n > LIMIT:
            bad.append(f"{path}: struct {m.group(1)} has {n} fields (limit {LIMIT})")
print("\n".join(bad) or f"all structs within {LIMIT} fields")
sys.exit(1 if bad else 0)
