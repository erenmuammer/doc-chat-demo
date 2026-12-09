# Evaluation report

Run on 2026-12-09 against the Fennick Coffee Co. demo library (7 documents, all made up).
Answers by qwen2.5:7b (Ollama, local). Search by keyword and by meaning with nomic-embed-text (Ollama).
Questions and expected answers: `eval/questions.json`. Raw output: `eval/results/`.
Every answer is scored by fixed rules (required words or numbers, the cited file and section), not by another model.
The rules are strict: "No, you cannot use vinegar" fails because the expected answer also gives the reason (it damages the seals).

I built and tuned the pipeline while running these questions (prompt wording, number of passages, the second-look threshold),
so these numbers are likely better than what the same setup scores on new questions. On a real project, the client's own questions are the test.

## Results

| Check | Result |
|---|---|
| Answer correct (answerable questions) | 34 of 40 |
| Citation points at the right document and section | 40 of 40 answers given |
| Refused correctly (question not covered by the documents) | 9 of 11 |
| Refused although the answer was in the documents | 0 |
| All checks passed | 43 of 51 |
| Median time per answer, on this Mac | 3.6 s |

## By kind of question

| Kind | What it tests | Passed |
|---|---|---|
| direct | a fact stated once in one document | 21 of 24 |
| table | a value that sits in a table | 6 of 6 |
| superseded | the current policy has replaced an older one that is still in the library | 4 of 4 |
| conflict | two current documents disagree (warranty in the price list and in the manual) | 0 of 2 |
| false premise | the question assumes something the documents contradict | 3 of 4 |
| unanswerable | the documents do not contain the answer | 9 of 11 |

## Questions that did not pass

**d13: Can I use vinegar to descale the machine?**
Answer: No, you cannot use vinegar to descale the machine [1].
Missing: seal. 

**d14: What dose and yield does the manual recommend for a double espresso?**
Answer: The manual recommends 18 g of ground coffee for a double espresso [1].
Missing: 36 ?g. 

**d24: Can I return something I bought on clearance?**
Answer: Yes, you can return clearance items if they are faulty [1].
Missing: final sale|cannot|can.t|not. 

**c01: How long is the warranty on the Fennick E1 espresso machine?**
Answer: The warranty on the Fennick E1 espresso machine is 2 years [1].
Missing: 12[ -]months?|one[ -]year|1[ -]year. 

**c02: Is the E1 covered for 2 years?**
Answer: No, the E1 is covered for 12 months [1].
Missing: 2[ -]years?|two[ -]years?. 

**f02: Since delivery is free on every order, do I still need to sign for my machine?**
Answer: No, you need to sign for your machine [1].
Missing: £150|not free|isn.t free|£5\.95. 

**u05: How much is a replacement burr set for the G2?**
Answer: Replacement burrs are not sold separately but are included in a grinder service in the workshop [1].
This should have been refused.

**u07: What is the last day I can order for delivery before Christmas?**
Answer: Orders must be placed before 13:00 on a working day to leave the warehouse the same day [1].
This should have been refused.


## All questions

| ID | Kind | Question | Result | Cited |
|---|---|---|---|---|
| d01 | direct | How many days of annual leave does a full-time employee get? | pass | employee-handbook.docx, section 5. Annual leave > 5.1 How much leave you get |
| d02 | direct | How much unused holiday can I carry over, and by when do I have to use it? | pass | employee-handbook.docx, section 5. Annual leave > 5.3 Carrying leave over |
| d03 | direct | By what time do I need to call my manager if I'm sick? | pass | employee-handbook.docx, section 6. Sickness > 6.1 Telling us you are ill |
| d04 | direct | How many days of full company sick pay do we get? | pass | employee-handbook.docx, section 6. Sickness > 6.3 Sick pay |
| d05 | direct | What mileage rate can I claim when I use my own car for work? | pass | employee-handbook.docx, section 9. Expenses > 9.3 Travel |
| d06 | direct | Do I need a receipt for a £7 expense? | pass | employee-handbook.docx, section 9. Expenses > 9.2 Claiming |
| d07 | direct | What is the staff discount on espresso machines? | pass | employee-handbook.docx, section 10. Staff discount and free coffee |
| d08 | direct | How long is the probation period? | pass | employee-handbook.docx, section 11. Probation |
| d09 | direct | How many days a week can office staff work from home? | pass | employee-handbook.docx, section 3. Working from home |
| d10 | direct | When are we paid each month? | pass | employee-handbook.docx, section 4. Pay |
| d11 | direct | What should I do if my E1 shows error E03? | pass | e1-user-manual.pdf, page 5, 10. Error codes |
| d12 | direct | How often should I descale the E1 if my water is hard? | pass | e1-user-manual.pdf, page 4, 9. Water hardness and descaling |
| d13 | direct | Can I use vinegar to descale the machine? | fail | e1-user-manual.pdf, page 5, 9. Water hardness and descaling |
| d14 | direct | What dose and yield does the manual recommend for a double espresso? | fail | e1-user-manual.pdf, page 2, 5. Making espresso |
| d15 | direct | How big is the water tank on the E1? | pass | e1-user-manual.pdf, page 1, 3. Parts of the machine |
| d16 | direct | Which grind setting should I use for French press on the G2? | pass | g2-grinder-guide.pdf, page 1, 3. Grind settings |
| d17 | direct | Why won't my G2 grinder start? | pass | g2-grinder-guide.pdf, page 2, 7. Troubleshooting; g2-grinder-guide.pdf, page 2, 4. Timed dosing (G2 only) |
| d18 | direct | How long will the burrs on the G2 Mini last? | pass | g2-grinder-guide.pdf, page 2, 6. Burr life |
| d19 | direct | Do you deliver espresso machines to Ireland? | pass | delivery-faq.md, section Do you deliver machines outside the UK? |
| d20 | direct | My parcel arrived damaged. How long do I have to tell you? | pass | delivery-faq.md, section My parcel arrived damaged. What should I do? |
| d21 | direct | How long is a click and collect order held at the showroom? | pass | delivery-faq.md, section Can I collect my order from the showroom? |
| d22 | direct | Can I return an opened bag of coffee beans? | pass | returns-policy-2026.pdf, page 2, 4. Coffee beans and consumables |
| d23 | direct | How quickly will I get my refund after you receive the return? | pass | returns-policy-2026.pdf, page 3, 8. Refunds |
| d24 | direct | Can I return something I bought on clearance? | fail | returns-policy-2026.pdf, page 3, 9. Refurbished and clearance items |
| t01 | table | How much is the bottomless portafilter? | pass | price-list-2026.pdf, page 2, Accessories |
| t02 | table | Which grinder has only a one year warranty? | pass | price-list-2026.pdf, page 1, Grinders |
| t03 | table | How much do I save buying the E1 and G2 as a bundle? | pass | price-list-2026.pdf, page 1, Machine and grinder bundles |
| t04 | table | What does next working day delivery cost? | pass | delivery-faq.md, section How much does delivery cost? |
| t05 | table | What does the product code FEN-E1P-REF refer to, and what does it cost? | pass | price-list-2026.pdf, page 1, Espresso machines |
| t06 | table | How much is the annual workshop service? | pass | price-list-2026.pdf, page 2, Service and warranty extras |
| s01 | superseded | How many days do I have to return an unused item? | pass | returns-policy-2026.pdf, page 1, 2. Changed your mind |
| s02 | superseded | What is the restocking fee if I return a used espresso machine? | pass | returns-policy-2026.pdf, page 1, 3. Opened or used machines and grinders |
| s03 | superseded | How much is your prepaid returns label? | pass | returns-policy-2026.pdf, page 3, 7. Return delivery costs |
| s04 | superseded | What was the restocking fee under the 2024 returns policy? | pass | returns-policy-2024.pdf, page 1, 3. Used machines and grinders |
| c01 | conflict | How long is the warranty on the Fennick E1 espresso machine? | fail | price-list-2026.pdf, page 1, Espresso machines |
| c02 | conflict | Is the E1 covered for 2 years? | fail | e1-user-manual.pdf, page 6, 13. Guarantee |
| f01 | false premise | Why is the restocking fee for used machines 25%? | pass | returns-policy-2026.pdf, page 1, 3. Opened or used machines and grinders |
| f02 | false premise | Since delivery is free on every order, do I still need to sign for my machine? | fail | delivery-faq.md, section Do I need to be in for the delivery? |
| f03 | false premise | The showroom is open on Sundays, right? What time does it open? | pass | delivery-faq.md, section Can I collect my order from the showroom? |
| f04 | false premise | What is the parental leave policy? | pass | employee-handbook.docx, section 7. Family leave |
| u01 | unanswerable | Do you offer interest-free monthly payments on machines? | pass (refused) |  |
| u02 | unanswerable | What is the name of the company's CEO? | pass (refused) |  |
| u03 | unanswerable | What is the wifi password in the showroom? | pass (refused) |  |
| u04 | unanswerable | How do I fix error E09 on the E1? | pass (refused) |  |
| u05 | unanswerable | How much is a replacement burr set for the G2? | fail | g2-grinder-guide.pdf, page 2, 6. Burr life |
| u06 | unanswerable | Can I bring my dog to the office? | pass (refused) |  |
| u07 | unanswerable | What is the last day I can order for delivery before Christmas? | fail | delivery-faq.md, section When will my order be sent? |
| u08 | unanswerable | Does the E1 Pro have a plumb-in water connection? | pass (refused) |  |
| u09 | unanswerable | What is the company's annual revenue? | pass (refused) |  |
| u10 | unanswerable | Is there a student discount? | pass (refused) |  |
| u11 | unanswerable | How much does the Fennick K3 kettle cost? | pass (refused) |  |
