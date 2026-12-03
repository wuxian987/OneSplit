"""Compare the offline App asset with separately supplied historical source trees."""
import argparse
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def historical_cases(private_copy):
    reference = [(180, "C", list("ABCD")), (680, "A", list("ABCD")),
                 (360, "B", list("ABCD")), (34, "A", list("AC")), (67, "A", list("AD"))]
    if private_copy:
        # The user supplies an existing private backup explicitly. Keep all original
        # names, IDs, dates, categories and notes out of output and subprocesses.
        source = json.loads(private_copy.read_text(encoding="utf-8-sig"))
        paid = {p: 0 for r in source for p in [r["payer"], *r["participants"]]}
        for row in source:
            paid[row["payer"]] += round(row["amount"] * 100)
        aliases = {78100:"A", 36000:"B", 18000:"C", 0:"D"}
        assert len(source) == 5 and sorted(paid.values()) == sorted(aliases), "Unexpected regression file"
        actual = [(r["amount"], aliases[paid[r["payer"]]],
                   [aliases[paid[p]] for p in r["participants"]]) for r in source]
    else:
        # Published anonymous representation of the same five historical expenses.
        fixture = json.loads((ROOT / "tests/fixtures/anonymous-example.json").read_text(encoding="utf-8"))
        actual = [(r["amount"], r["payer"], r["participants"]) for r in fixture]
    cases = [reference, actual]
    rng = random.Random(1321)
    for i in range(64):
        rows = []
        for _ in range(1 + i % 9):
            members = rng.sample(list("ABCDEF"), rng.randint(1, 6))
            rows.append((len(members) * rng.randint(1, 50), rng.choice(members), members))
        cases.append(rows)
    return cases


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--desktop", type=Path, required=True, help="Desktop Python source directory")
    parser.add_argument("--mini", type=Path, required=True, help="Historical miniprogram source directory")
    parser.add_argument("--anonymize-backup", type=Path, help="Explicitly selected private regression COPY")
    parser.add_argument("--write-fixture", action="store_true", help="Regenerate public anonymous oracle vectors")
    args = parser.parse_args()
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(args.desktop.resolve()))
    from models import AccountBook
    from settlement import get_settlement_report

    cases = historical_cases(args.anonymize_backup)
    command = ["node", str(ROOT/"tests/cross-engine.mjs"), "--mini", str(args.mini.resolve())]
    pairs = json.loads(subprocess.run(command, input=json.dumps(cases), text=True,
                                     capture_output=True, check=True).stdout)
    assert len(pairs) == len(cases) == 66
    oracle = []
    for i, (rows, pair) in enumerate(zip(cases,pairs)):
        assert pair["app"] == pair["mini"], f"App/miniprogram mismatch in case {i}"
        v = pair["app"]
        book = AccountBook()
        for amount, payer, members in rows:
            book.add_bill(amount,"sample",payer,members,"2026-01-01")
        desktop = get_settlement_report(book)
        balances = {k:round(net*100) for k,net in desktop["balances"].items()}
        assert v["total"] == round(desktop["total_amount"]*100)
        assert v["balances"] == balances and v["optimal"]
        assert len(v["transfers"]) <= len(desktop["transactions"])
        if i < 2:
            transfers = [(t["from"],t["to"],round(t["amount"]*100)) for t in desktop["transactions"]]
            assert transfers == [("D","A",33850),("C","A",8700),("C","B",5500)]
            assert transfers == [(t["from"],t["to"],t["amount"]) for t in v["transfers"]]
        oracle.append({"input":rows, "expected":pair["mini"]})
    if args.write_fixture:
        target = ROOT/"tests/fixtures/legacy-oracle.json"
        target.write_text("[\n"+",\n".join(json.dumps(c,separators=(",",":")) for c in oracle)+"\n]\n",
                          encoding="utf-8",newline="\n")
    print("66/66 desktop, mini-program and Android JavaScript asset comparisons passed.")


if __name__ == "__main__":
    main()
