#!/usr/bin/env python3
"""Transactions CSV column numbers (1-based). Matches App.tsx parser order."""

COLUMNS = [
    "dealNumber",
    "customerId",
    "mainAccount",
    "transactionDate",
    "transactionAmount",
]

def main():
    print("Transactions CSV columns (1-based):")
    print("-" * 50)
    for i, name in enumerate(COLUMNS, start=1):
        print(f"  {i:2}  {name}")
    print("-" * 50)
    print("Header row (comma-separated):")
    print(",".join(COLUMNS))

if __name__ == "__main__":
    main()
