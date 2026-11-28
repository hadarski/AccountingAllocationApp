# Accounting Allocation App

**Live Demo:** [https://accounting-allocation-app.vercel.app/](https://accounting-allocation-app.vercel.app/)

An interactive web application built with **React**, **TypeScript**, and **Vite** for modeling, validating, and analyzing accounting revenue and expense allocations across time periods, allocation schedules, and recognition categories. All project documentation is maintained directly in Markdown without external office documents.

## Key Features

- **Three-Tab Interface**:
  - **Dashboard**: Tracks net recognition, income vs. expense recognition, period-over-period trends across month-end intervals, category mix filtering, and top influencing customers.
  - **Instructions**: Supports adding **Automatic** and **Manual** allocation instructions, editing end dates on active automatic rules, and restoring default instructions.
  - **Data**: Displays deals with allocations in the selected period, supports column sorting, and exports results to CSV.
- **Cross-Industry Sample Dataset**: Uses hard-coded sample transactions and instructions spanning `SaaS`, `Retail`, `Manufacturing`, `Healthcare`, `Advisory`, and `Hospitality`.
- **Allocation Schedules**: Calculates allocations using `straight-line`, `SYD (accelerated)`, and `SYD (reverse)` methods over a defined period in months.
- **Instruction Validation & Closed Selectors**:
  - **Automatic instructions**: `Main account` and `Allocation months` (12 month checkboxes, selected by default) are constrained to existing dataset values and valid month selections.
  - **Manual instructions**: `Customer ID` and `Recognition category` are constrained to values derived from existing data, and `Deal number` must follow the `9XXXX` format without duplicating existing deal numbers.

## Getting Started

### Prerequisites
- Node.js (v18+ recommended)
- npm

### Installation & Local Development
```bash
npm install
npm run dev
```

### Production Build
```bash
npm run build
```

### Deployment
The application is configured as a Vite project and deployed via Vercel at https://accounting-allocation-app.vercel.app/, with automatic updates on pushes to the main branch.


