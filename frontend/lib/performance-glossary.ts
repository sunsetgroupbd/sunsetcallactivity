/**
 * Full meaning of the short codes used on the Performance Report (hover help).
 * TB = Token to Booking, IRTB = Irregular TB, CTB = Cancel TB,
 * CL = Client, SH = Share, Q = Quantity, P = Price, C = Collection, D = Dues.
 */
export const PERFORMANCE_HELP: Record<string, string> = {
  // Groups
  EMI: "EMI — monthly installment customers of this employee.",
  TB: "TB — Token to Booking: customers who paid a token and are moving to a full booking.",
  IRTB: "IRTB — Irregular Token to Booking: TB customers who are not paying on schedule.",
  CTB: "CTB — Cancelled Token to Booking: TB customers who cancelled.",

  // EMI
  emi_client: "EMI Client — number of customers paying EMI. Auto = customers who paid EMI this month (admin can override).",
  emi_monthly: "EMI Monthly — total EMI amount due this month from all EMI clients (admin input).",
  emi_collected: "EMI Collected — EMI amount actually collected this month (auto, from sales entries).",
  emi_irregular: "EMI Irregular — number of EMI clients who did not pay on time (admin input).",
  emi_irregular_amount: "EMI Irregular Amount — EMI amount not paid by the irregular clients (admin input).",
  emi_regular: "EMI Regular — EMI clients paying on time = EMI Client − EMI Irregular (calculated).",

  // TB
  tb_cl_qnty: "TB-CL-Q — Token to Booking Client Quantity: number of TB clients. Auto = clients who paid TB this month (admin can override).",
  tb_sh_qnty: "TB-SH-Q — Token to Booking Share Quantity: number of shares those TB clients took (admin input).",
  tb_sh_price: "TB-SH-P — Token to Booking Share Price: total price of those TB shares (admin input).",
  tb_sh_col: "TB-SH-C — Token to Booking Share Collection: amount collected against TB shares. Auto = TB collected this month (admin can override).",
  tb_sh_dues: "TB-SH-D — Token to Booking Share Dues: amount still due = TB Share Price − TB Share Collection (calculated).",

  // IRTB
  irtb_cl_qnty: "IRTB-CL-Q — Irregular TB Client Quantity: number of TB clients paying irregularly (admin input).",
  irtb_cl_sh_price: "IRTB-CL-SH-P — Irregular TB Client Share Price: total share price of the irregular TB clients (admin input).",
  irtb_sh_col: "IRTB-SH-C — Irregular TB Share Collection: amount collected from irregular TB clients (admin input).",
  irtb_sh_dues: "IRTB-SH-D — Irregular TB Share Dues: amount still due = IRTB Price − IRTB Collection (calculated).",

  // CTB
  ctb_cl_qnty: "CTB-CL-Q — Cancelled TB Client Quantity: number of TB clients who cancelled (admin input).",
  ctb_cl_sh_price: "CTB-CL-SH-P — Cancelled TB Client Share Price: total share price of the cancelled TB clients (admin input).",
  ctb_sh_col: "CTB-SH-C — Cancelled TB Share Collection: amount that had been collected from the cancelled TB clients (admin input).",
  ctb_sh_dues: "CTB-SH-D — Cancelled TB Share Dues: amount that was still due = CTB Price − CTB Collection (calculated).",

  // Header
  fb_lead: "FB Lead — active leads from Facebook owned by this employee.",
  fair_lead: "Fair Lead — active leads collected at fairs owned by this employee.",
  other_lead: "Other Lead — active leads from other sources (cold, reference, personal).",
  total_lead: "Total Lead — all active leads owned by this employee.",
  twd: "TWD — Total Working Days of the month (set on Performance Inputs; default 26).",
  total_present: "Total Present — days the employee was present this month (admin input). Used for the Attendance score.",
  monthly_target: "Monthly Target — management sales target for the month (daily target × 30).",
  collected: "Collected — New Sales + Token to Booking + EMI collected this month.",
  achievement: "Achievement — Collected ÷ Monthly Target.",
};
