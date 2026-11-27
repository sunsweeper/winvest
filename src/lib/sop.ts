// The 13-phase SOP (standard operating procedure) behind each checklist task. Ticks are stored by position in deal.cl.sop.
export interface SopTask { t: string; w: string; d: string }
export const SOP_PHASES: { n: number; icon: string; label: string; tasks: SopTask[] }[] = [
 {
  n: 1,
  icon: "📁",
  label: "Deal Tracker / File Setup",
  tasks: [
   {
    t: "Create property in Deal Tracker and upload executed agreements/addenda.",
    w: "TC",
    d: "Immediately"
   },
   {
    t: "Enter seller contacts, property address, price, EMD, effective date, access/inspection period and closing date.",
    w: "TC",
    d: "Same day"
   },
   {
    t: "Identify transaction type: Cash / Assignment / Novation / Subject-To / Other.",
    w: "TC / Acq.",
    d: "Same day"
   },
   {
    t: "Enter title/escrow contacts and calendar all contractual deadlines.",
    w: "TC",
    d: "Same day"
   },
   {
    t: "Create seller communication/update schedule and verify acquisition notes are complete.",
    w: "TC / Acq.",
    d: "Within 24 hrs"
   }
  ]
 },
 {
  n: 2,
  icon: "🤝",
  label: "Seller Onboarding",
  tasks: [
   {
    t: "Introduce TC; confirm seller contact information and all owners/parties on title.",
    w: "TC",
    d: "Within 24 hrs"
   },
   {
    t: "Explain next steps, expected timeline and title/closing process.",
    w: "TC",
    d: "Initial call"
   },
   {
    t: "Send/collect Seller's Disclosure Statement, if applicable.",
    w: "TC / Seller",
    d: "ASAP"
   },
   {
    t: "Schedule photos and inspection/walkthrough, if required.",
    w: "TC / Seller",
    d: "ASAP"
   },
   {
    t: "Obtain key/lockbox/access instructions and confirm occupancy status.",
    w: "TC / Seller",
    d: "ASAP"
   },
   {
    t: "Obtain tenant/lease information, if applicable.",
    w: "TC / Seller",
    d: "ASAP"
   }
  ]
 },
 {
  n: 3,
  icon: "📄",
  label: "Seller Documents / Stips",
  tasks: [
   {
    t: "Most recent mortgage statement(s), including second mortgage/HELOC.",
    w: "Seller / TC",
    d: "ASAP"
   },
   {
    t: "Land survey and HOA information, statements, balances or delinquency information.",
    w: "Seller / TC",
    d: "ASAP"
   },
   {
    t: "Names, phones and emails of all persons appearing on title.",
    w: "Seller / TC",
    d: "ASAP"
   },
   {
    t: "Homestead information; solar lease/loan statement and payoff information.",
    w: "Seller / TC",
    d: "ASAP"
   },
   {
    t: "Foreclosure notices / Notice of Trustee Sale; lien notices; property tax statements.",
    w: "Seller / TC",
    d: "Immediate if applicable"
   },
   {
    t: "Judgment/lawsuit, divorce, or bankruptcy information affecting property.",
    w: "Seller / TC",
    d: "Immediate if applicable"
   },
   {
    t: "Will, probate documents, Letters Testamentary/Administration, death certificate(s).",
    w: "Seller / TC",
    d: "ASAP if applicable"
   },
   {
    t: "Power of Attorney; trust/certificate of trust; entity documents, if applicable.",
    w: "Seller / TC",
    d: "ASAP"
   },
   {
    t: "Existing leases/tenant information and insurance claim information, if applicable.",
    w: "Seller / TC",
    d: "ASAP"
   }
  ]
 },
 {
  n: 4,
  icon: "🏦",
  label: "Title / Escrow / EMD",
  tasks: [
   {
    t: "Open escrow and send complete executed contract package to title.",
    w: "TC",
    d: "Immediately"
   },
   {
    t: "Confirm title receipt and EMD amount/deadline.",
    w: "TC / Title",
    d: "Same day"
   },
   {
    t: "Deposit EMD by contractual deadline and obtain written receipt.",
    w: "TC / Buyer",
    d: "Per contract"
   },
   {
    t: "Request/review title commitment and track all curative requirements.",
    w: "TC / Title",
    d: "Ongoing"
   },
   {
    t: "Track mortgage/HELOC payoffs, HOA, taxes, liens and judgments.",
    w: "TC / Title",
    d: "Ongoing"
   },
   {
    t: "Identify missing heirs, spouses, owners or required signatories immediately.",
    w: "TC / Title",
    d: "Immediate"
   },
   {
    t: "Maintain regular communication with title until all requirements are cleared.",
    w: "TC",
    d: "At least weekly"
   }
  ]
 },
 {
  n: 5,
  icon: "📝",
  label: "Memorandum of Contract",
  tasks: [
   {
    t: "Determine whether MOC is required under company policy and executed agreements.",
    w: "TC / Mgmt.",
    d: "Immediately"
   },
   {
    t: "Prepare MOC with correct parties, property address and legal description.",
    w: "TC",
    d: "ASAP"
   },
   {
    t: "Obtain required execution/notarization and submit for recording.",
    w: "TC / Seller",
    d: "ASAP"
   },
   {
    t: "Confirm recording; save recorded copy and instrument number in Deal Tracker.",
    w: "TC",
    d: "Upon recording"
   },
   {
    t: "Escalate rejected recording, ownership or legal-description discrepancies.",
    w: "TC",
    d: "Immediately"
   }
  ]
 },
 {
  n: 6,
  icon: "📜",
  label: "Promissory Note / DOT",
  tasks: [
   {
    t: "Confirm requirement under executed transaction documents.",
    w: "TC / Mgmt.",
    d: "Immediately"
   },
   {
    t: "Prepare Promissory Note and applicable Deed of Trust; verify legal description/parties.",
    w: "TC / Counsel",
    d: "Per documents"
   },
   {
    t: "Schedule mobile notary and coordinate required seller/spouse signatures.",
    w: "TC",
    d: "Per deadline"
   },
   {
    t: "Obtain originals; deliver to appropriate title/custodian and confirm recording if applicable.",
    w: "TC / Title",
    d: "Promptly"
   }
  ]
 },
 {
  n: 7,
  icon: "🏠",
  label: "Dispo Preparation",
  tasks: [
   {
    t: "Confirm photos, access/lockbox, occupancy and property condition.",
    w: "Dispo / TC",
    d: "Before marketing"
   },
   {
    t: "Estimate repairs and prepare property description/comps/ARV information.",
    w: "Dispo",
    d: "Before marketing"
   },
   {
    t: "Confirm disposition/asking price and assemble buyer package.",
    w: "Dispo / Acq.",
    d: "Before marketing"
   },
   {
    t: "Verify contemplated marketing is permitted under transaction structure/agreements.",
    w: "Dispo / Mgmt.",
    d: "Before marketing"
   }
  ]
 },
 {
  n: 8,
  icon: "📊",
  label: "InvestorLift — Day 1–10",
  tasks: [
   {
    t: "Upload qualified property to InvestorLift with accurate information/photos.",
    w: "Dispo",
    d: "Day 1"
   },
   {
    t: "Begin buyer outreach; respond to inquiries and schedule walkthroughs.",
    w: "Dispo",
    d: "Days 1–10"
   },
   {
    t: "Track all offers and follow up with interested buyers.",
    w: "Dispo",
    d: "Daily"
   },
   {
    t: "Request Proof of Funds and evaluate buyer ability/experience where appropriate.",
    w: "Dispo",
    d: "Before acceptance"
   },
   {
    t: "Obtain assignment/end-buyer EMD where required and update Deal Tracker.",
    w: "Dispo / TC",
    d: "Per agreement"
   },
   {
    t: "Complete 10-day review: offers, pricing, activity and additional channels.",
    w: "Dispo / Mgmt.",
    d: "Day 10"
   },
   {
    t: "Escalate to Kevin/Acquisitions if there are no acceptable offers.",
    w: "Dispo",
    d: "Day 10"
   }
  ]
 },
 {
  n: 9,
  icon: "🔄",
  label: "Novation / Equity Protection",
  tasks: [
   {
    t: "If no acceptable InvestorLift offer, review eligibility for Novation/listing strategy.",
    w: "Mgmt. / Acq.",
    d: "Day 10"
   },
   {
    t: "Confirm executed Novation documents permit contemplated listing/marketing.",
    w: "TC / Mgmt.",
    d: "Before listing"
   },
   {
    t: "Select Realtor/listing agent and provide property information/photos.",
    w: "Dispo / TC",
    d: "After approval"
   },
   {
    t: "Set listing price and coordinate MLS/listing preparation.",
    w: "Mgmt. / Agent",
    d: "ASAP"
   },
   {
    t: "Monitor MLS, Zillow, Redfin, HAR, Realtor.com, Facebook and approved channels.",
    w: "Dispo / Agent",
    d: "Ongoing"
   },
   {
    t: "Track showings, feedback, offers and seller updates.",
    w: "TC / Dispo",
    d: "Ongoing"
   }
  ]
 },
 {
  n: 10,
  icon: "🤝",
  label: "End Buyer / Assignment",
  tasks: [
   {
    t: "Obtain signed Assignment Agreement or applicable buyer agreement.",
    w: "Dispo / TC",
    d: "Before commitment"
   },
   {
    t: "Verify assignment/purchase price, POF/financing and buyer EMD requirement.",
    w: "Dispo",
    d: "Before acceptance"
   },
   {
    t: "Confirm buyer EMD deposited by deadline and send agreement to title.",
    w: "TC / Title",
    d: "Per agreement"
   },
   {
    t: "Confirm closing date and track lender requirements, inspections and walkthroughs.",
    w: "TC / Buyer",
    d: "Ongoing"
   },
   {
    t: "Confirm buyer remains ready, willing and able to close.",
    w: "TC / Dispo",
    d: "Regularly"
   },
   {
    t: "Escalate missed EMD, funding issues, nonperformance or extension requests immediately.",
    w: "TC / Dispo",
    d: "Immediately"
   },
   {
    t: "Maintain backup-buyer activity until transaction is secure.",
    w: "Dispo",
    d: "Ongoing"
   }
  ]
 },
 {
  n: 11,
  icon: "⏰",
  label: "Pre-Closing — 7–10 Days",
  tasks: [
   {
    t: "Confirm title status and identify all remaining requirements.",
    w: "TC / Title",
    d: "7–10 days prior"
   },
   {
    t: "Confirm payoffs, HOA, taxes, liens and judgments are addressed.",
    w: "TC / Title",
    d: "7–10 days prior"
   },
   {
    t: "Confirm all heirs/owners/spouses/signatories are available.",
    w: "TC",
    d: "7–10 days prior"
   },
   {
    t: "Confirm end-buyer funding/readiness and seller closing appointment.",
    w: "TC / Buyer",
    d: "7–10 days prior"
   },
   {
    t: "Schedule mobile notary/remote signing when permitted and necessary.",
    w: "TC",
    d: "As needed"
   },
   {
    t: "Confirm seller identification and secure title wire-verification procedures.",
    w: "TC / Seller",
    d: "Before closing"
   },
   {
    t: "Review settlement statement when available and confirm seller proceeds.",
    w: "TC / Mgmt.",
    d: "Before signing"
   },
   {
    t: "Confirm possession/vacate date, keys, remotes and any holdback/post-closing possession.",
    w: "TC / Seller",
    d: "Before closing"
   }
  ]
 },
 {
  n: 12,
  icon: "🎉",
  label: "Closing Day",
  tasks: [
   {
    t: "Confirm every required seller and buyer has signed.",
    w: "TC / Title",
    d: "Closing day"
   },
   {
    t: "Confirm lender/buyer funds received and transaction is FUNDED, not merely signed.",
    w: "TC / Title",
    d: "Closing day"
   },
   {
    t: "Confirm title is authorized to disburse proceeds.",
    w: "TC / Title",
    d: "Closing day"
   },
   {
    t: "Confirm seller and Winvestment/assignment proceeds are disbursed.",
    w: "TC / Title",
    d: "Closing day"
   },
   {
    t: "Confirm possession/key transfer and resolve outstanding closing conditions.",
    w: "TC",
    d: "Closing day"
   }
  ]
 },
 {
  n: 13,
  icon: "✅",
  label: "Post-Closing",
  tasks: [
   {
    t: "Obtain final settlement statement and recorded deed when available.",
    w: "TC / Title",
    d: "Post-close"
   },
   {
    t: "Confirm all company proceeds received and update Deal Tracker to CLOSED/FUNDED.",
    w: "TC",
    d: "Same day"
   },
   {
    t: "Upload final closing package and close outstanding tasks.",
    w: "TC",
    d: "Within 24 hrs"
   },
   {
    t: "Handle release/termination of recorded instruments when required.",
    w: "TC / Counsel",
    d: "As required"
   },
   {
    t: "Request seller review/testimonial and add seller to referral/follow-up database.",
    w: "TC",
    d: "Post-close"
   },
   {
    t: "Record final profit/disposition information and complete transaction audit/archive.",
    w: "TC / Mgmt.",
    d: "Within 2 days"
   }
  ]
 }
];
