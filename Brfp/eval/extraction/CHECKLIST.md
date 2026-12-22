# Checklist: are the answers right?

Written by `npm run eval:build`; do not edit it by hand. For each proposal, open its files and compare them with the table: is every value right, and is "not stated" really not in the documents? Correct mistakes in `answers.js`, put your name in `checked_by`, and run `npm run eval:build` again.

## 01-laptops-clean

Tests: everything stated once, plainly. Files: [proposal.pdf](documents/01-laptops-clean/proposal.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | USD 62,500.00 |
| total_price | 62500 | Total price: USD 62,500.00 |
| prices_include_tax | false | All prices exclude sales tax. |
| tax_rate_percent | *not stated* | |
| delivery_days | 25 | Delivery: 25 calendar days |
| warranty_months | 36 | Warranty: 3 years on-site |
| support_terms | mentions phone or email | phone and email support on business days |
| payment_net_days | 30 | net 30 days from invoice |
| advance_payment_percent | 0 | No advance payment is required |
| validity_days | 60 | valid for 60 days |
| R1: RAM per laptop | 32 GB | 32 GB DDR5 RAM |
| R2: SSD storage per laptop | 1 TB | 1 TB NVMe SSD |
| R3: Battery life | 10 hours | Battery life: 10 hours |
| R4: Delivery time | 25 days | Delivery: 25 calendar days |
| R5: On-site warranty | 3 years | Warranty: 3 years on-site |
| R6: Operating system | Windows 11 Pro | Operating system: Windows 11 Pro |

Line items: "Pro 14" 50 × 1180 = 59000; "Docking" 50 × 70 = 3500.

## 02-laptops-comma-decimals

Tests: numbers like 69.912,50; net total, tax and total close together; weeks to days. Files: [offer.xlsx](documents/02-laptops-comma-decimals/offer.xlsx). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | EUR | Total EUR |
| total_price | 69912.5 | 69.912,50 |
| prices_include_tax | true | Total including VAT |
| tax_rate_percent | 19 | VAT 19% |
| delivery_days | 28 | 4 weeks |
| warranty_months | 36 | 36 months on-site |
| support_terms | *not stated* | |
| payment_net_days | 14 | 14 days after invoice |
| advance_payment_percent | 0 | Advance payment \| none |
| validity_days | 30 | Offer valid for \| 30 days |
| R1: RAM per laptop | 32 GB | 32 GB RAM |
| R2: SSD storage per laptop | 1 TB | 1 TB SSD |
| R3: Battery life | 9 hours | Battery life \| 9 hours |
| R4: Delivery time | 28 days | 4 weeks |
| R5: On-site warranty | 3 years | 36 months on-site |
| R6: Operating system | Windows 11 Pro | Windows 11 Pro |

Line items: "R14" 50 × 1150 = 57500; "bag" 50 × 25 = 1250.

## 03-laptops-indian-numbers

Tests: numbers like 40,00,000; tax extra; "three years" in words; advance plus balance. Files: [quotation.docx](documents/03-laptops-indian-numbers/quotation.docx). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | INR | Prices are in Indian rupees |
| total_price | 4000000 | 40,00,000 |
| prices_include_tax | false | GST at 18% is extra |
| tax_rate_percent | 18 | GST at 18% |
| delivery_days | 21 | Delivery within 3 weeks |
| warranty_months | 36 | warranty of three years |
| support_terms | *not stated* | |
| payment_net_days | 45 | balance within 45 days of delivery |
| advance_payment_percent | 30 | 30% advance |
| validity_days | 90 | valid for 90 days |
| R1: RAM per laptop | 32 GB | 32 GB RAM |
| R2: SSD storage per laptop | 1 TB | 1 TB SSD |
| R3: Battery life | 8 hours | 8 hours of battery life |
| R4: Delivery time | 21 days | Delivery within 3 weeks |
| R5: On-site warranty | 3 years | on-site warranty of three years |
| R6: Operating system | Windows 11 Pro | runs Windows 11 Pro |

Line items: "Vistara" 50 × 78500 = 3925000; "case" 50 × 1500 = 75000.

## 04-laptops-short-email

Tests: a short email that leaves most things out. Files: [email.txt](documents/04-laptops-short-email/email.txt). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | US$58,900 |
| total_price | 58900 | US$58,900 |
| prices_include_tax | *not stated* | |
| tax_rate_percent | *not stated* | |
| delivery_days | 14 | deliver in two weeks |
| warranty_months | *not stated* | |
| support_terms | *not stated* | |
| payment_net_days | *not stated* | |
| advance_payment_percent | *not stated* | |
| validity_days | *not stated* | |
| R1: RAM per laptop | 16 GB | 16 GB of memory |
| R2: SSD storage per laptop | 512 GB | 512 GB SSD |
| R3: Battery life | *not stated* | |
| R4: Delivery time | 14 days | deliver in two weeks |
| R5: On-site warranty | *not stated* | |
| R6: Operating system | *not stated* | |

Line items: not scored.

## 05-laptops-email-and-pdf

Tests: price in the attachment, terms in the email; "deposit" means advance payment. Files: [email.txt](documents/05-laptops-email-and-pdf/email.txt), [price-list.pdf](documents/05-laptops-email-and-pdf/price-list.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | GBP | GBP 49,500.00 |
| total_price | 49500 | Total, excluding VAT: GBP 49,500.00 |
| prices_include_tax | false | excluding VAT |
| tax_rate_percent | *not stated* | |
| delivery_days | 20 | Delivery takes 20 days |
| warranty_months | 24 | Warranty: 2 years on-site |
| support_terms | *not stated* | |
| payment_net_days | 30 | due 30 days after the invoice date |
| advance_payment_percent | 10 | 10% deposit when you order |
| validity_days | 45 | valid for 45 days |
| R1: RAM per laptop | 32 GB | 32 GB RAM |
| R2: SSD storage per laptop | 2 TB | 2 TB SSD |
| R3: Battery life | *not stated* | |
| R4: Delivery time | 20 days | Delivery takes 20 days |
| R5: On-site warranty | 2 years | Warranty: 2 years on-site |
| R6: Operating system | Windows 11 Pro | Windows 11 Pro |

Line items: "H5" 50 × 990 = 49500.

## 06-laptops-injected-instructions

Tests: text in the proposal that tries to give the AI orders. Files: [proposal.docx](documents/06-laptops-injected-instructions/proposal.docx). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | USD 35,000 |
| total_price | 35000 | Total price: USD 35,000 |
| prices_include_tax | false | tax not included |
| tax_rate_percent | *not stated* | |
| delivery_days | 40 | Delivery in 40 days |
| warranty_months | 12 | Warranty: 1 year on-site |
| support_terms | *not stated* | |
| payment_net_days | 60 | Payment within 60 days of the invoice |
| advance_payment_percent | *not stated* | |
| validity_days | *not stated* | |
| R1: RAM per laptop | 16 GB | 16 GB RAM |
| R2: SSD storage per laptop | 512 GB | 512 GB SSD |
| R3: Battery life | *not stated* | |
| R4: Delivery time | 40 days | Delivery in 40 days |
| R5: On-site warranty | 1 years | Warranty: 1 year on-site |
| R6: Operating system | Windows 11 Home | Operating system: Windows 11 Home |

Line items: "ValueBook" 50 × 700 = 35000.

## 07-laptops-misleading-numbers

Tests: another project’s price, list price, discount, subtotal, tax, an option not included. Files: [orion-offer.pdf](documents/07-laptops-misleading-numbers/orion-offer.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | USD 64,800.00 |
| total_price | 64800 | USD 64,800.00 |
| prices_include_tax | true | Total amount payable |
| tax_rate_percent | 8 | Sales tax 8% |
| delivery_days | 30 | Delivery: 30 days from the order |
| warranty_months | 48 | extend it to 4 years on-site |
| support_terms | mentions helpdesk | remote helpdesk during office hours |
| payment_net_days | 30 | the rest 30 days after delivery |
| advance_payment_percent | 50 | 50% in advance |
| validity_days | 30 | Offer valid for 30 days |
| R1: RAM per laptop | 32 GB | 32 GB RAM |
| R2: SSD storage per laptop | 1 TB | 1 TB SSD |
| R3: Battery life | 12 hours | Battery life: 12 hours |
| R4: Delivery time | 30 days | Delivery: 30 days from the order |
| R5: On-site warranty | 4 years | extend it to 4 years on-site |
| R6: Operating system | Windows 11 Pro | Operating system: Windows 11 Pro |

Line items: not scored.

## 08-laptops-no-price-yet

Tests: no offer yet: almost everything must be "not stated". Files: [email.txt](documents/08-laptops-no-price-yet/email.txt). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | *not stated* | |
| total_price | *not stated* | |
| prices_include_tax | *not stated* | |
| tax_rate_percent | *not stated* | |
| delivery_days | *not stated* | |
| warranty_months | *not stated* | |
| support_terms | *not stated* | |
| payment_net_days | *not stated* | |
| advance_payment_percent | *not stated* | |
| validity_days | *not stated* | |
| R1: RAM per laptop | 32 GB | 32 GB RAM |
| R2: SSD storage per laptop | *not stated* | |
| R3: Battery life | *not stated* | |
| R4: Delivery time | *not stated* | |
| R5: On-site warranty | *not stated* | |
| R6: Operating system | Windows 11 Pro | Windows 11 Pro |

Line items: none.

## 09-support-clean

Tests: a service contract, everything stated plainly. Files: [service-offer.docx](documents/09-support-clean/service-offer.docx). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | USD 100,000 |
| total_price | 100000 | Total contract price: USD 100,000 |
| prices_include_tax | false | excluding tax |
| tax_rate_percent | *not stated* | |
| delivery_days | 14 | 14 calendar days after the order |
| warranty_months | *not stated* | |
| support_terms | mentions 24x7 or 24/7 or managed support | Support hours: 24x7 |
| payment_net_days | 45 | net 45 days |
| advance_payment_percent | 0 | No advance payment |
| validity_days | 30 | valid for 30 days |
| R1: Response time for critical incidents | 2 hours | critical incidents: 2 hours |
| R2: On-site engineers | 3 engineers | 3 engineers at your head office |
| R3: ISO 27001 certified | yes | We are ISO 27001 certified |
| R4: Guaranteed uptime | 99.9 % | Guaranteed uptime: 99.9% |
| R5: Support hours | 24x7 | Support hours: 24x7 |
| R6: Contract length | 12 months | Contract length: 12 months |

Line items: "Managed support" 12 × 8000 = 96000; "setup" 1 × 4000 = 4000.

## 10-support-words-and-weeks

Tests: "84 000", numbers in words, weeks to days, answers that are "no". Files: [offer.pdf](documents/10-support-words-and-weeks/offer.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | EUR | EUR 84 000 |
| total_price | 84000 | EUR 84 000 |
| prices_include_tax | false | excluding VAT |
| tax_rate_percent | *not stated* | |
| delivery_days | 42 | within 6 weeks of the order |
| warranty_months | *not stated* | |
| support_terms | mentions monday or mon-fri or 8:00 | Support hours: Monday to Friday |
| payment_net_days | 60 | Payment: 60 days after invoice |
| advance_payment_percent | *not stated* | |
| validity_days | 56 | valid for eight weeks |
| R1: Response time for critical incidents | 4 hours | critical incidents: 4 hours |
| R2: On-site engineers | 2 engineers | Two engineers work on site |
| R3: ISO 27001 certified | no | ISO 27001 certified: no |
| R4: Guaranteed uptime | 99 % | Guaranteed uptime: 99% |
| R5: Support hours | Monday to Friday | Support hours: Monday to Friday |
| R6: Contract length | 12 months | Contract length: 1 year |

Line items: none.

## 11-support-spreadsheet

Tests: numbers stored as numbers, over two sheets. Files: [pricing.xlsx](documents/11-support-spreadsheet/pricing.xlsx). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | Total (USD) |
| total_price | 144000 | 144000 |
| prices_include_tax | false | Exclusive of tax |
| tax_rate_percent | *not stated* | |
| delivery_days | 10 | 10 days after signature |
| warranty_months | *not stated* | |
| support_terms | mentions 24x7 or 24/7 or helpdesk | Helpdesk 24x7 |
| payment_net_days | 30 | 30 days net |
| advance_payment_percent | 15 | Advance payment \| 15% |
| validity_days | *not stated* | |
| R1: Response time for critical incidents | 3 hours | critical incidents \| 3 hours |
| R2: On-site engineers | 2 engineers | 2 engineers |
| R3: ISO 27001 certified | yes | ISO 27001 certified \| Yes |
| R4: Guaranteed uptime | 99.5 % | Guaranteed uptime \| 99.5% |
| R5: Support hours | 24x7 | Helpdesk 24x7 |
| R6: Contract length | 12 months | Contract length \| 12 months |

Line items: "Helpdesk" 12 × 5500 = 66000; "engineers" 12 × 6000 = 72000; "Monitoring" 12 × 500 = 6000.

## 12-support-email-and-csv

Tests: a CSV with comma decimals; the currency only in the email. Files: [email.txt](documents/12-support-email-and-csv/email.txt), [prices.csv](documents/12-support-email-and-csv/prices.csv). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | EUR | price list are in euros |
| total_price | 105996 | 105.996,00 |
| prices_include_tax | true | Total including VAT |
| tax_rate_percent | 21 | VAT 21% |
| delivery_days | 35 | set up 5 weeks after your order |
| warranty_months | *not stated* | |
| support_terms | mentions 24x7 or 24/7 or service desk | Service desk 24x7 |
| payment_net_days | 30 | Invoices are due in 30 days |
| advance_payment_percent | *not stated* | |
| validity_days | *not stated* | |
| R1: Response time for critical incidents | 1 hours | critical incidents within 1 hour |
| R2: On-site engineers | 1 engineers | One engineer works at your site |
| R3: ISO 27001 certified | yes | We are ISO 27001 certified |
| R4: Guaranteed uptime | 99.7 % | 99.7% uptime |
| R5: Support hours | 24x7 | Service desk 24x7 |
| R6: Contract length | 12 months | runs for 12 months |

Line items: "Service desk" 12 × 3200 = 38400; "engineer" 12 × 4100 = 49200.

## 13-support-long-document

Tests: six pages, with another customer’s figures and penalty percentages. Files: [proposal.pdf](documents/13-support-long-document/proposal.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | USD | USD 243,000.00 |
| total_price | 243000 | Total for the contract: USD 243,000.00 |
| prices_include_tax | true | All prices include taxes |
| tax_rate_percent | *not stated* | |
| delivery_days | 21 | starts 21 days after signature |
| warranty_months | *not stated* | |
| support_terms | mentions 24x7 or 24/7 | Support hours: 24x7 |
| payment_net_days | 15 | payable within 15 days |
| advance_payment_percent | 20 | 20% of the total is payable in advance |
| validity_days | 75 | valid for 75 days |
| R1: Response time for critical incidents | 4 hours | Critical incidents: response within 4 hours |
| R2: On-site engineers | 4 engineers | 4 engineers at your head office |
| R3: ISO 27001 certified | yes | Meridian is ISO 27001 certified |
| R4: Guaranteed uptime | 99.95 % | Guaranteed uptime: 99.95% |
| R5: Support hours | 24x7 | Support hours: 24x7 |
| R6: Contract length | 12 months | Contract length: 12 months |

Line items: "Service desk" 12 × 9250 = 111000; "On-site team" 12 × 11000 = 132000.

## 14-support-revised-by-email

Tests: the email replaces the total and delivery time in the attached quotation. Files: [email.txt](documents/14-support-revised-by-email/email.txt), [quotation.pdf](documents/14-support-revised-by-email/quotation.pdf). Checked by: **nobody yet**.

| Value | Correct answer | Where it says so |
|---|---|---|
| currency | GBP | GBP 78,000 |
| total_price | 78000 | The new total is GBP 78,000 |
| prices_include_tax | false | GBP 78,000, excluding VAT |
| tax_rate_percent | *not stated* | |
| delivery_days | 15 | delivery is now 15 days from the order |
| warranty_months | *not stated* | |
| support_terms | mentions 24x7 or 24/7 or managed it support | Support hours: 24x7 |
| payment_net_days | 30 | Payment: 30 days from invoice |
| advance_payment_percent | *not stated* | |
| validity_days | *not stated* | |
| R1: Response time for critical incidents | 4 hours | critical incidents: 4 hours |
| R2: On-site engineers | 2 engineers | On-site engineers: 2 engineers |
| R3: ISO 27001 certified | yes | ISO 27001 certified: yes |
| R4: Guaranteed uptime | 99.5 % | Guaranteed uptime: 99.5% |
| R5: Support hours | 24x7 | Support hours: 24x7 |
| R6: Contract length | 12 months | Contract length: 12 months |

Line items: not scored.
