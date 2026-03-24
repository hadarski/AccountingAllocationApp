#!/usr/bin/env python3
"""Instruction CSV column numbers (1-based). Matches App.tsx parser order."""

COLUMNS = [
    "instructionType",
    "instructionStartDate",
    "allocationMethod",
    "allocationPeriodMonths",
    "mainAccount",
    "instructionEndDate",
    "allocationMonths",
    "dealNumber",
    "customerId",
    "allocationAmount",
    "allocationType",
]

def main():
    print("Instruction CSV columns (1-based):")
    print("-" * 50)
    for i, name in enumerate(COLUMNS, start=1):
        print(f"  {i:2}  {name}")
    print("-" * 50)
    print("Header row (comma-separated):")
    print(",".join(COLUMNS))

if __name__ == "__main__":
    main()
