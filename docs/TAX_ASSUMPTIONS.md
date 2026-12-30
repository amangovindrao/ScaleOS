# Tax assumptions for CA review

This list describes how ScaleOs currently calculates GST and records TDS. It is a description of the software, not tax advice. Please mark each item as accepted or needing a change before the system is used for real invoices.

The rules live in `apps/api/src/finance/tax-logic.ts`, `tax-store.ts`, `finance-logic.ts` and `billing.service.ts`, `apps/api/src/sales/flow.service.ts` and `database/src/jobs/documents.ts`.

## A. Scope and configuration

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | All supplies are treated as services. There is no separate handling for goods.                                                                                                     |
| A2  | No GST rates, SAC codes, TDS rates or TDS section codes are built in. Each workspace enters its own.                                                                               |
| A3  | Every GST and TDS rule has a start date and an optional end date. Both dates are inclusive. Versions of the same rule cannot overlap.                                              |
| A4  | A rule's rate and codes are never edited. Adding a later version closes the earlier open-ended one on the day before. An end date can be brought forward but not extended.        |
| A5  | Rates are entered with up to 2 decimal places (0 to 100). SAC codes must be 4 to 8 digits and are optional. TDS section codes are free text up to 40 characters.                    |
| A6  | One GSTIN per workspace. Multiple registrations in different states are not supported.                                                                                             |
| A7  | A GSTIN is checked for format (14th character `Z`) and check digit only. The system does not verify that the registration exists or is active.                                     |
| A8  | The financial year starts in April by default. The start month is configurable in finance settings and is not forced to April for GST.                                             |
| A9  | "Today" is the calendar date in the workspace time zone (default Asia/Kolkata).                                                                                                    |

## B. Choosing GST or non-GST

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | GST is off by default. Turning it on requires a valid GSTIN.                                                                                                                       |
| B2  | When GST is on and a default GST rule is set, new invoices are GST invoices unless the user chooses otherwise.                                                                     |
| B3  | A GST-registered workspace can still choose "non-GST" for an individual invoice. The system does not ask why.                                                                      |
| B4  | The tax type of a draft cannot be changed. A new draft is needed.                                                                                                                  |
| B5  | A non-GST invoice is titled "Invoice". It is not called a "Bill of Supply".                                                                                                        |
| B6  | A non-GST invoice can still carry a free-form tax percentage entered by the user, shown as "Tax". It may be tax-inclusive.                                                         |
| B7  | When a project invoice is created without choosing a tax type and GST does not apply, the tax percentages from the proposal are copied. Choosing "non-GST" sets them to zero.      |

## C. Place and type of supply

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | The supplier's state is the first two digits of its GSTIN.                                                                                                                         |
| C2  | Place of supply is the state in the client's GSTIN. Without a GSTIN it is the state code saved on the client. Without either, it is the supplier's state.                          |
| C3  | Place of supply cannot be overridden on a single invoice. Special place-of-supply rules (for example immovable property or events) are not modelled.                               |
| C4  | Same state means CGST + SGST. Different states mean IGST.                                                                                                                          |
| C5  | Union territories are labelled SGST. There is no separate UTGST label.                                                                                                             |
| C6  | The place of supply is printed as the 2-digit code only, without the state name.                                                                                                   |
| C7  | A supply is an export only when the user ticks "export" on the client. The system does not check the legal conditions for export of services. Place of supply is then code `96`.   |
| C8  | With an LUT number whose validity covers the invoice date, exports carry 0% tax and the note "Supply meant for export under Letter of Undertaking without payment of integrated tax." |
| C9  | Without a valid LUT, exports are charged IGST at the normal rate. No export endorsement is printed in that case.                                                                   |
| C10 | Only one LUT is stored per workspace. SEZ supplies are not modelled.                                                                                                               |

## D. Calculation and rounding

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Amounts are calculated in whole paise.                                                                                                                                             |
| D2  | GST invoice prices are always treated as exclusive of tax.                                                                                                                         |
| D3  | The GST rate comes from the rule effective on the invoice date. A rate typed on the line is ignored. Each line can use its own rule.                                               |
| D4  | The invoice date defaults to the day the draft is created. The API accepts earlier or later dates. Issuing does not move the date.                                                 |
| D5  | Per line: gross = quantity × price; discount = gross × discount %; taxable value = gross − discount; tax = taxable value × rate. Each step rounds half-up to the nearest paisa.     |
| D6  | Discounts are treated as given on the invoice and reduce the taxable value.                                                                                                        |
| D7  | Tax is calculated once per line and then halved. If the tax is an odd number of paise, the extra paisa goes to CGST, so CGST and SGST can differ by ₹0.01.                         |
| D8  | Invoice totals are the sum of the rounded lines. There is no round-off to the nearest rupee.                                                                                       |
| D9  | If the GSTINs, place of supply, supply type or applicable rule changed after the draft was made, issuing is blocked until the draft is saved again.                                |
| D10 | Time is billed as one line: hourly rate × total minutes ÷ 60, rounded half-up.                                                                                                     |

## E. Numbering and immutability

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | GST invoices, GST credit notes and receipt vouchers use `PREFIX/YYZZ/0001`, for example `INV/2627/0001`. The limit is 16 characters.                                               |
| E2  | Each document type has its own series per workspace, restarting every financial year.                                                                                              |
| E3  | The invoice prefix is up to 4 letters or digits. Credit notes use `CN` and receipt vouchers use `RV`.                                                                              |
| E4  | A GST invoice gets its number when issued. Drafts carry a temporary `DRAFT-…` reference, so abandoned drafts leave no gaps.                                                        |
| E5  | Non-GST invoices and credit notes, and ordinary payment receipts, keep the older configurable format (default `PREFIX-2026-0001`). Non-GST invoice numbers are given at draft time. |
| E6  | After issue, the database blocks changes to the number, client, currency, exchange rate, dates, totals, notes, terms, lines and tax details, and blocks deletion.                  |
| E7  | An issued invoice with no net payment can still be voided. Its number stays used and the billed work becomes available to invoice again.                                           |

## F. What the invoice shows

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | A GST invoice is titled "Tax Invoice", including zero-rated and 0% invoices.                                                                                                       |
| F2  | Supplier name (legal name, or workspace name), client name and supplier address are frozen at issue. The supplier address is optional.                                             |
| F3  | Shown: invoice number and date, due date, both GSTINs when present, place of supply, LUT number, SAC per line when present, quantity, price, tax rate and line total.              |
| F4  | CGST, SGST and IGST are printed as invoice totals. The per-line split is stored but not printed.                                                                                   |
| F5  | Not printed: client address, per-line discount and taxable value, reverse charge indicator, amount in words, signature or authorised signatory.                                    |
| F6  | The "How to pay" text comes from current settings and is not frozen with the invoice.                                                                                              |
| F7  | PDFs support Latin characters only. Other scripts print as "?" and the rupee sign prints as "INR".                                                                                 |

## G. Proposals, advances and receipt vouchers

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Tax on a proposal is an estimate typed by the user. The final GST invoice recalculates it from the rules, so the two totals can differ.                                            |
| G2  | A deposit is a percentage of the proposal total including its estimated tax. One deposit per proposal, paid in full.                                                               |
| G3  | A deposit is treated as an advance for services. Every deposit produces a receipt voucher, including for non-GST workspaces.                                                       |
| G4  | When GST is on, the whole advance is treated as tax-inclusive at the workspace's single default GST rate effective on the receipt date. Mixed rates are not split.                 |
| G5  | Tax in an advance = advance × rate ÷ (100 + rate), rounded half-up. Taxable value is the remainder.                                                                                |
| G6  | A GST-enabled workspace must have a default GST rule before any deposit can be collected.                                                                                          |
| G7  | The voucher shows GSTINs, place of supply, SAC, rate, taxable value and tax. It does not show the client address, a reverse charge indicator or a signature.                        |
| G8  | Receipt vouchers cannot be edited or deleted.                                                                                                                                      |
| G9  | The final invoice charges GST on the full value. When it is issued, the advance is applied as a payment. There is no separate report of tax adjusted against advances.             |
| G10 | The final invoice must be at least the deposit and in the same currency. An unpaid deposit request is cancelled when the final invoice is issued.                                  |
| G11 | There is no refund voucher for a returned advance.                                                                                                                                 |

## H. Credit notes

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | A credit note always refers to one issued invoice and is dated on the day it is created.                                                                                           |
| H2  | On a GST invoice, each credit line uses the rate originally charged. If no rule is named, the first invoice line's rate is used.                                                   |
| H3  | Total credit notes cannot exceed the invoice total. There is no cap per tax rate, and credited tax is not compared with the tax originally charged.                                |
| H4  | The statutory time limit for issuing credit notes is not checked.                                                                                                                  |
| H5  | A credit note reduces the unpaid balance. Any excess over that balance stays unapplied until a refund is recorded.                                                                 |
| H6  | Credit notes store one tax amount per line. There is no stored CGST/SGST/IGST split and no credit note PDF.                                                                        |
| H7  | Debit notes are not supported.                                                                                                                                                     |

## I. TDS

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Only TDS deducted by the client is recorded. TDS that the workspace itself must deduct is not covered.                                                                             |
| I2  | The user enters the TDS amount manually. The configured rate is stored for reference and does not limit or calculate the amount.                                                   |
| I3  | The TDS rule effective on the payment date is used. The section code and rate are copied onto the entry.                                                                           |
| I4  | The recorded base is the full taxable value of the invoice, excluding GST, even for a part payment. A single entry cannot exceed that base.                                        |
| I5  | TDS can only be recorded together with a manual payment above zero against an invoice. It cannot be recorded on deposits or gateway payments.                                      |
| I6  | Cash plus TDS settles the invoice and cannot exceed the balance.                                                                                                                   |
| I7  | TDS thresholds, lower-deduction certificates and higher rates for missing PAN are not applied automatically.                                                                       |
| I8  | TDS stays counted after a partial refund. It stops counting when the payment is fully refunded or reversed.                                                                        |
| I9  | There is no reconciliation with Form 26AS, AIS or TDS certificates.                                                                                                                |

## J. Payments and foreign currency

| #   | Assumption                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | A gateway payment is dated on the day the webhook is processed. Gateway fees and settlement timing are ignored.                                                                    |
| J2  | A payment must be in the invoice currency.                                                                                                                                         |
| J3  | GST invoices may be in a foreign currency. Tax is calculated in that currency. The exchange rate defaults to 1 and no INR equivalent is printed.                                   |
| J4  | The older tax summary report adds up tax on all issued invoices, GST and non-GST. It ignores credit notes and advances, treats all vendor bill tax as input tax, and adds different currencies together. It is not fit for filing. |
| J5  | Every currency is assumed to have 2 decimal places.                                                                                                                                |

## K. Not covered

Composition scheme, reverse charge, cess, TCS, e-invoicing (IRN and QR code), e-way bills, input tax credit eligibility, GSTR returns, milestone or part invoicing of a proposal, and negative change requests.
