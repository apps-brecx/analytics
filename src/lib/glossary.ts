// What every number in the dashboard means, in one place, so the same number is explained the same way on
// every page. The info icons (components/ui/InfoTip) read from here, and the Summary cards (CARDS in
// metrics.ts) take their explanation from here too. Keep this file free of server-only imports: the icons
// render in the browser.
//
// Each entry: label (the name), what (one plain sentence), how (the formula, as the code works it out),
// from (where the data comes from and which day it is counted on). When a calculation changes in the code,
// change its words here in the same commit.

export type Term = { label: string; what: string; how?: string; from?: string };

// Shared phrases, so the date rules read the same everywhere.
const LEDGER = "From Shopify's sales records, counted on the day each sale, edit or refund happened (the same rule as Shopify's own sales reports). Only the sales channels picked at the top.";
const ORDER_DAY = "Counted on the day each order was placed, from orders in the sales channels picked at the top. Cancelled orders carry no cost.";
const ADS = "From each ad platform's own reports, by the day the platform shows it in its ad account.";
const PIXEL = "From our own tracking on syruvia.com (started Dec 9, 2026), real people only: known bots and one-page scraper visits are left out. Counted on the day the visit started (store time).";
const CREDIT = "From our attribution: each order placed in these dates (not cancelled, picked sales channels) is shared between the channels clicked before it (our tracking's visits, or Shopify's record of the visit when our tracking missed it), using the model picked at the top. Counted on the order date.";
const EMAILS = "From Klaviyo's own reports (campaigns count on the day they were sent, flows on the day each message went out) and Shopify's report on Shopify Email (each send, open and click on the day it happened). Both are read by themselves every hour.";
const KLAVIYO = "From Klaviyo's own reports. Campaigns count on the day they were sent; flows on the day each message went out.";
const PLAT_CLAIM = "The platform's own count: it includes people who only saw an ad without clicking, and platforms don't know about each other, so the same order can be claimed by several of them.";

const LIVE = "From our own tracking on syruvia.com, right now: real people only (known bots and one-page scraper visits left out). Updates every 10 seconds.";

const base = {
  // ------------------------------------------------------------ store (Summary cards)
  totalSales: { label: "Total sales", what: "Everything customers were charged: net sales plus shipping and taxes.", how: "Net sales + shipping charged + taxes + duties and other fees.", from: LEDGER },
  netSales: { label: "Net sales", what: "Product sales after discounts and returns, before shipping and tax.", how: "Gross sales − discounts − returns. Gift cards are not sales.", from: LEDGER },
  grossSales: { label: "Gross sales", what: "Product sales at full price, before discounts and returns.", how: "Each line's price × quantity.", from: LEDGER },
  orders: { label: "Orders", what: "Orders that sold at least one product, counted the way Shopify counts them.", how: "Orders placed in these dates with a product on them. An order cancelled later still counts here; its refund shows under Returns.", from: LEDGER },
  aov: { label: "Average order (AOV)", what: "The average net sales per order.", how: "Net sales ÷ orders worth more than $0 placed in these dates.", from: LEDGER },
  unitsPerOrder: { label: "Units per order", what: "How many items an average order has.", how: "Units sold ÷ orders.", from: LEDGER },
  units: { label: "Units sold", what: "Items sold, less items returned.", how: "Sum of quantities sold − quantities refunded.", from: LEDGER },
  newCustomers: { label: "New customers", what: "Customers placing their first order with the store.", how: "Customers whose order in these dates is their first order on any sales channel (Shopify's own count).", from: ORDER_DAY },
  returningCustomers: { label: "Returning customers", what: "Customers who had ordered before and ordered again.", how: "Customers with an order in these dates that is not their first.", from: ORDER_DAY },
  newRevenue: { label: "New-customer revenue", what: "Net sales from first orders.", how: "Net sales of orders that are the customer's first order.", from: LEDGER },
  returningRevenue: { label: "Returning revenue", what: "Net sales from repeat orders.", how: "Net sales of orders that are not the customer's first.", from: LEDGER },
  discounts: { label: "Discounts", what: "Money taken off products by discount codes and automatic discounts.", how: "Line discounts. Free-shipping discounts are taken off shipping charged instead.", from: LEDGER },
  discountRate: { label: "Discount rate", what: "How much of the full price was taken off.", how: "Discounts ÷ gross sales.", from: LEDGER },
  discountedOrders: { label: "Orders with a discount", what: "Orders that used a code, an automatic discount or a free-shipping promotion.", how: "Orders placed in these dates with a discount on a product or on shipping. A sale price on the product itself is not a discount.", from: LEDGER },
  discountedShare: { label: "Share of orders with a discount", what: "How many of the orders used a discount.", how: "Orders with a discount ÷ all orders.", from: LEDGER },
  discountedAov: { label: "Average order with a discount", what: "The average net sales of an order that used a discount, after the discount.", how: "Net sales of orders with a discount ÷ those orders, worth more than $0, placed in these dates.", from: LEDGER },
  fullPriceAov: { label: "Average order without a discount", what: "The average net sales of an order that used no discount.", how: "Net sales of orders without a discount ÷ those orders, worth more than $0, placed in these dates.", from: LEDGER },
  promoOrders: { label: "Orders", what: "Orders that used this code or promotion.", how: "An order that used two is counted under both.", from: LEDGER },
  promoNew: { label: "New customers", what: "Orders with this code or promotion that were the customer's first order.", from: LEDGER },
  promoSales: { label: "Sales", what: "Net sales of the orders that used this code or promotion.", how: "The whole order after discounts and returns, not only the discounted products.", from: LEDGER },
  promoGiven: { label: "Discount given", what: "What this code or promotion took off.", how: "Each product line's discount, split between its promotions the way Shopify split it.", from: LEDGER },
  promoRate: { label: "Discount rate", what: "How much this code or promotion took off its orders.", how: "Discount given ÷ gross sales of the orders that used it.", from: LEDGER },
  promoAov: { label: "Average order", what: "The average net sales of an order that used this code or promotion.", how: "Sales ÷ those orders worth more than $0.", from: LEDGER },
  returns: { label: "Returns", what: "Money refunded for products, on the day of the refund.", how: "Refunded products and refund adjustments (cancellations show here when refunded).", from: LEDGER },
  refundRate: { label: "Refund rate", what: "The share of gross sales that was refunded.", how: "Returns ÷ gross sales.", from: LEDGER },
  shippingCharged: { label: "Shipping charged", what: "What customers paid for shipping.", how: "Shipping on orders, after free-shipping discounts and shipping refunds.", from: LEDGER },
  taxes: { label: "Taxes", what: "Sales tax collected. It is passed on to the state, so it is not counted in profit.", how: "Taxes on orders, less refunded tax.", from: LEDGER },

  // ------------------------------------------------------------ profit
  cogs: { label: "Product cost (COGS)", what: "What the products sold cost the business.", how: "Each line's unit cost × quantity, using the cost that was in effect on the order date.", from: `Costs from Inventory Hub (or entered on the Costs page). ${ORDER_DAY}` },
  grossProfit: { label: "Gross profit", what: "What is left of sales after product cost.", how: "Net sales + shipping charged − COGS.", from: "Sales counted on the day they happened, costs on the order date." },
  grossMargin: { label: "Gross margin", what: "Gross profit as a share of what was charged for products and shipping.", how: "Gross profit ÷ (net sales + shipping charged)." },
  shippingCost: { label: "Shipping cost", what: "What the store paid for shipping labels.", how: "The price paid for each label in Veeqo (else Inventory Hub's figure, else the shipping rule on the Costs page), plus each order's share of what UPS, Amazon Shipping and USPS billed above or below those prices that month (carrier invoices in FBM).", from: ORDER_DAY },
  paymentFees: { label: "Payment fees", what: "What the payment processor kept from each order.", how: "Shopify Payments' actual fee (from its payout ledger, which also has Shop Pay Installments fees); for Faire orders, Faire's payment processing fee written on the order; for other gateways, the fee rule on the Costs page.", from: ORDER_DAY },
  channelFees: { label: "Marketplace fees", what: "What marketplaces such as Faire, Target+, Temu, Shein and Etsy kept from each sale as their commission.", how: "Faire's commission as written on each Faire order; for other marketplaces, the marketplace fee % rule on the Costs page.", from: ORDER_DAY },
  sellingFees: { label: "Fees", what: "Payment fees and marketplace fees together.", how: "Payment fees + marketplace fees.", from: ORDER_DAY },
  adSpend: { label: "Ad spend", what: "Total spent on advertising, every platform together.", how: "Meta + Google Ads + TikTok spend + Shop Campaigns + the cost of sending with Shopify Email + Impact affiliate commissions + spend added on the Costs page.", from: `${ADS} On a one-day chart, Meta and Google Ads spend goes in the hour each platform reports it; spend only known for the whole day is spread evenly over the hours so far.` },
  cmBeforeAds: { label: "Contribution before ads", what: "Profit from orders before any ad spend.", how: "Gross profit − shipping cost − payment fees − marketplace fees." },
  contribution: { label: "Profit", what: "Profit after the costs that come with every order and after ads, before overheads (the industry calls it contribution margin, or CM3).", how: "Gross profit − shipping cost − payment fees − marketplace fees − ad spend." },
  expenses: { label: "Custom expenses", what: "Overheads and other costs entered on the Costs page. Software and platform fees are not counted.", how: "Monthly costs spread evenly by day, one-time costs on their date, % of revenue, per-order and per-item costs." },
  netProfit: { label: "Net profit", what: "What the business kept after every cost the dashboard knows about.", how: "Profit − custom expenses." },
  netMargin: { label: "Net margin", what: "Net profit as a share of net sales.", how: "Net profit ÷ net sales." },
  profitPerOrder: { label: "Net profit per order", what: "Net profit spread over every order.", how: "Net profit ÷ orders." },
  costCoverage: { label: "Product cost coverage", what: "How much of the sales have a product cost on file. Below 100% means profit reads too high.", how: "1 − (net sales of orders with a line that has no cost ÷ net sales)." },

  // ------------------------------------------------------------ marketing efficiency
  mer: { label: "Blended ROAS (MER)", what: "Sales for every $1 of ad spend, from all sources together.", how: "Net sales (picked sales channels) ÷ total ad spend.", from: "Not attribution: it doesn't matter which ad gets credit." },
  ncroas: { label: "New-customer ROAS", what: "First-order sales for every $1 of ad spend.", how: "New-customer revenue ÷ ad spend." },
  cac: { label: "Ad cost per customer (CAC)", what: "Ad spend for every customer who ordered.", how: "Ad spend ÷ customers who ordered in these dates (new and returning)." },
  ncac: { label: "Ad cost per new customer", what: "Ad spend for every new customer.", how: "Ad spend ÷ new customers." },
  poas: { label: "Profit per ad dollar (POAS)", what: "Order profit for every $1 of ad spend. Above 1 means ads paid for themselves.", how: "(Gross profit − shipping cost − payment fees − marketplace fees) ÷ ad spend." },
  affiliateRevenue: { label: "Affiliate revenue (our model)", what: "Real sales our model credits to affiliates and influencers (Impact partners, creators and similar links).", how: "Each order's net sales × the share of credit affiliate visits get (our model, 30-day clicks).", from: "Every order placed in these dates, credited from our tracking's visits (or Shopify's record of the visit when our tracking missed it). Counted on the order date." },
  breakEvenRoas: { label: "Break-even ROAS", what: "The ROAS needed for ads to pay for themselves, given today's margins.", how: "Net sales ÷ contribution before ads (that is, 1 ÷ the margin left after product, shipping and fees)." },

  // ------------------------------------------------------------ numbers only the report builder shows
  impressions: { label: "Impressions", what: "How many times the ads were shown.", from: ADS },
  returningRate: { label: "Returning customer rate", what: "The share of customers who ordered that had ordered before.", how: "Returning customers ÷ customers who ordered.", from: ORDER_DAY },
  refundedOrders: { label: "Refunded orders", what: "Orders with something returned or refunded in these dates.", from: LEDGER },
  cancelledOrders: { label: "Cancelled orders", what: "Orders placed in these dates that were later cancelled.", from: ORDER_DAY },
  giftCardsSold: { label: "Gift cards sold", what: "Money taken for gift cards. It is owed to the customer, so it is not counted as sales.", from: LEDGER },
  productProfit: { label: "Product profit", what: "What is left of product sales after what the products cost.", how: "Net sales − product cost, for each item. Shipping, fees and ads are not taken off. Products with no cost count as $0 cost.", from: LEDGER },
  contributionMargin: { label: "Profit margin", what: "Profit after ads, before overheads, as a share of net sales.", how: "Profit ÷ net sales." },
  platformPurchases: { label: "Purchases (platform says)", what: "How many purchases the ad platforms say they drove.", from: PLAT_CLAIM },
  platformCpa: { label: "Cost per purchase (platform says)", what: "Ad spend for every purchase the platform claims.", how: "Spend ÷ the platform's own purchases.", from: PLAT_CLAIM },
  videoViews: { label: "Video views (3 seconds)", what: "How many times a video ad was watched for at least 3 seconds.", how: "TikTok reports 2-second views. Google doesn't share this.", from: ADS },
  emailOpens: { label: "Email opens", what: "How many people opened an email. Apple Mail opens emails by itself, so this reads high.", from: EMAILS },
  emailUnsubscribes: { label: "Email unsubscribes", what: "How many people unsubscribed from an email.", from: EMAILS },
  emailOrders: { label: "Email orders (Klaviyo-reported)", what: "Orders Klaviyo says its emails drove.", from: KLAVIYO },
  smsRecipients: { label: "Texts delivered", what: "How many text messages were sent out.", from: KLAVIYO },
  smsClicks: { label: "Text clicks", what: "People who clicked a link in a text message.", from: KLAVIYO },
  smsOrders: { label: "Text orders (Klaviyo-reported)", what: "Orders Klaviyo says its texts drove.", from: KLAVIYO },
  pageviews: { label: "Page views", what: "How many pages were opened on the store.", from: PIXEL },
  purchaseSessions: { label: "Visits with a purchase", what: "Visits that ended in an order.", from: PIXEL },
  atcSessions: { label: "Visits with an add to cart", what: "Visits where something was put in the cart.", from: PIXEL },
  checkoutSessions: { label: "Visits that started checkout", what: "Visits that reached checkout.", from: PIXEL },
  bounces: { label: "Visits that left after one page", what: "Visits that saw one page and left within 10 seconds.", from: PIXEL },
  websiteSales: { label: "Sales from visits", what: "The value of the orders placed during these visits.", how: "Order value as it was at checkout, counted on the day the visit started. Only orders our tracking saw.", from: PIXEL },
  salesPerVisit: { label: "Sales per visit", what: "What an average visit brings in.", how: "Sales from visits ÷ visits.", from: PIXEL },
  cartAbandonment: { label: "Carts left behind", what: "The share of visits that put something in the cart but didn't buy.", how: "1 − (visits with a cart and a purchase ÷ visits with an add to cart).", from: PIXEL },
  productViewVisits: { label: "Visits that viewed a product", what: "Visits that opened a product page.", from: PIXEL },
  productViewCount: { label: "Product page views", what: "How many times product pages were opened. The same visit can count more than once.", from: PIXEL },
  cartAdds: { label: "Cart adds", what: "How many times something was added to a cart.", from: PIXEL },
  cartRemovals: { label: "Cart removals", what: "How many times something was taken out of a cart.", from: PIXEL },
  storeSearches: { label: "Store searches", what: "How many times people used the store's own search box.", from: PIXEL },
  emptySearches: { label: "Searches with no results", what: "Store searches that found nothing.", from: PIXEL },
  codesTried: { label: "Discount codes tried", what: "How many times a shopper entered a discount code, whether it worked or not.", from: PIXEL },

  // ------------------------------------------------------------ website (Summary cards)
  visitors: { label: "Visitors", what: "Different people who visited the site.", how: "Unique visitors (one per browser) with at least one counted visit. Bots are never counted: a visit counts only once the visitor moves the mouse, touches the screen or types.", from: PIXEL },
  newVisitors: { label: "New visitors", what: "Visitors seen for the first time in these dates.", how: "Visitors whose first visit is in these dates.", from: PIXEL },
  sessions: { label: "Visits", what: "Visits to the site.", how: "A new visit starts after 30 minutes without activity, or when someone comes back from a new ad or link. Counted only once the visitor moves the mouse, touches the screen or types (bots never do).", from: PIXEL },
  buyers: { label: "Buyers", what: "Visitors who placed an order.", how: "Visitors with a visit that ended in a purchase.", from: PIXEL },
  visitorToBuyer: { label: "Visitor to buyer", what: "The share of visitors who bought.", how: "Buyers ÷ visitors.", from: PIXEL },
  sessionCvr: { label: "Visits that bought", what: "The share of visits that ended in a purchase.", how: "Visits with a purchase ÷ visits.", from: PIXEL },
  atcRate: { label: "Add-to-cart rate", what: "The share of visits where something went in the cart.", how: "Visits with an add to cart ÷ visits.", from: PIXEL },
  checkoutRate: { label: "Checkout start rate", what: "The share of visits that reached checkout.", how: "Visits that started checkout ÷ visits.", from: PIXEL },
  checkoutCompletion: { label: "Checkout completion", what: "How many started checkouts turned into orders.", how: "Visits with a purchase ÷ visits that started checkout.", from: PIXEL },
  bounceRate: { label: "Left after one page", what: "Visits that left almost straight away.", how: "Visits with one page and under 10 seconds of activity ÷ visits.", from: PIXEL },
  pagesPerSession: { label: "Pages per session", what: "How many pages an average visit sees.", how: "Page views ÷ visits.", from: PIXEL },
  avgEngagedSec: { label: "Avg engaged time", what: "Time an average visit actually spent looking at the site.", how: "Time the tab was open and in front ÷ visits (a hidden tab doesn't count).", from: PIXEL },

  // ------------------------------------------------------------ email & SMS (Summary cards)
  klaviyoCredited: { label: "Klaviyo revenue (our model)", what: "Real sales our model credits to the emails and texts (SMS) Klaviyo sent, together. Shopify Email is not in it.", how: "Each order's net sales × the share of credit clicks from Klaviyo messages get (our model, 30-day clicks).", from: "Every order placed in these dates, credited from our tracking's visits (or Shopify's record of the visit when our tracking missed it). A click is Klaviyo's when its link says so." },
  emailRevenue: { label: "Email revenue (Klaviyo-reported)", what: "Sales Klaviyo says its emails drove.", how: "Klaviyo's conversion value for emails: orders placed within its attribution window after an open or click. Opens count, so it over-claims.", from: KLAVIYO },
  smsRevenue: { label: "SMS revenue (Klaviyo-reported)", what: "Sales Klaviyo says its texts drove.", how: "Klaviyo's conversion value for SMS: orders placed within its attribution window after a text.", from: KLAVIYO },
  emailClicks: { label: "Email clicks", what: "People who clicked a link in an email.", how: "Unique clicks in Klaviyo and Shopify Email (one per person per email).", from: EMAILS },
  emailRecipients: { label: "Emails delivered", what: "How many emails were sent out.", how: "Everyone Klaviyo and Shopify Email sent a message to, once per message.", from: EMAILS },

  // ------------------------------------------------------------ attribution and ads (used on many pages)
  spend: { label: "Spend", what: "What was spent on ads.", how: "Spend from the ad platforms, plus what Shopify bills for Shop Campaigns and Shopify Email, plus spend added on the Costs page for channels with no connection.", from: ADS },
  creditedRevenue: { label: "Sales (credited)", what: "The part of real sales our attribution gives to this channel, campaign or ad.", how: "Each order's net sales × the share of credit it gets. Every order counts once in total, so these add up to real sales (except Triple Attribution).", from: CREDIT },
  creditedOrders: { label: "Orders credited", what: "Orders credited by our model. Can be a fraction: an order shared by two channels counts 0.5 for each.", how: "Sum of each order's share of credit.", from: CREDIT },
  newOrdersCredited: { label: "New customers", what: "Credited orders that were the customer's first order.", how: "Sum of credit on first orders. Can be a fraction.", from: CREDIT },
  roas: { label: "ROAS (our model)", what: "Sales credited for every $1 spent on ads.", how: "Sales credited by our model ÷ spend.", from: CREDIT },
  ncRoas: { label: "New-customer ROAS", what: "First-order sales credited for every $1 spent.", how: "Credited sales from first orders ÷ spend.", from: CREDIT },
  cpa: { label: "Cost per order", what: "Spend for every credited order.", how: "Spend ÷ orders credited.", from: CREDIT },
  ncCpa: { label: "Cost per new customer", what: "Spend for every credited new customer.", how: "Spend ÷ new-customer orders credited.", from: CREDIT },
  profitAfterAds: { label: "Profit after ads", what: "Profit from the credited orders, after paying for the ads.", how: "Credited profit − spend. Credited profit = each order's (net sales + shipping charged − product cost − shipping label − payment fee) × its share of credit.", from: CREDIT },
  creditedProfit: { label: "Profit credited", what: "Profit from the orders credited to this channel, before any ad spend.", how: "Each order's (net sales + shipping charged − product cost − shipping label − payment fee) × its share of credit.", from: CREDIT },
  platformClaim: { label: "Platform says", what: "The sales Meta, Google Ads, TikTok or Klaviyo say they drove.", how: "Purchase value from the platform's own reports. Meta: 7-day click + 1-day view. Google: purchase conversions by conversion date. Klaviyo: its own attribution window.", from: PLAT_CLAIM },
  platformRoas: { label: "ROAS (platform says)", what: "ROAS as the ad platform reports it.", how: "The platform's own purchase value ÷ spend.", from: PLAT_CLAIM },
  overClaim: { label: "Over-claim", what: "How many times more the platform claims than our model credits it.", how: "Platform says ÷ sales credited by our model. 1.0x = they agree." },
  overReported: { label: "Over-claim", what: "How much more a platform reports for itself than our model credits it.", how: "(Platform says ÷ sales credited − 1), as a percentage." },
  ctr: { label: "CTR (click-through rate)", what: "The share of ad views that led to a click.", how: "Clicks ÷ impressions. Meta counts link clicks only; Google and TikTok use their own click count.", from: ADS },
  cpm: { label: "CPM", what: "The cost of 1,000 ad views.", how: "Spend ÷ impressions × 1,000.", from: ADS },
  cpc: { label: "CPC (cost per click)", what: "The cost of one click on an ad.", how: "Spend ÷ clicks.", from: ADS },
  clicks: { label: "Clicks", what: "Clicks on the ad, as the platform counts them.", how: "Meta: link clicks. Google and TikTok: their own click count.", from: ADS },
  hookRate: { label: "Hook rate", what: "How often a video ad stopped the scroll.", how: "3-second video views ÷ impressions (TikTok reports 2-second views).", from: ADS },
  watchedToEnd: { label: "Watched to end", what: "How many people who started the video watched all of it.", how: "Full views ÷ 3-second views.", from: ADS },
  verdict: { label: "Verdict", what: "A quick read on each ad.", how: "Too early = under $50 spend. Tiring = CTR in its last 7 days is 30%+ below its first 7 (needs 14 days with views). No sales credited = $50+ spent and not one sale credited to it. Winner = at least one whole credited order and ROAS 30%+ above the average of the ads shown (never on zero sales). Losing = under half the average." },
  modelColumns: { label: "Same sales, every model", what: "The same real orders, credited by each attribution model side by side, so you can see which channels start journeys and which close them.", how: "Each model column adds up to real net sales, except Triple Attribution, which gives every clicked channel the whole order.", from: CREDIT },
  timeToConvert: { label: "Time from first visit to purchase", what: "How long buyers took from their first tracked visit to ordering.", how: "Orders grouped by days between the first tracked visit and the order.", from: "Only orders our tracking saw. Counted on the order date." },

  // ------------------------------------------------------------ attribution page headline
  attrSpend: { label: "Spend", what: "Total ad spend on every channel shown below.", how: "Sum of spend across channels (or campaigns/ads when you drill in).", from: ADS },
  attrRevenue: { label: "Sales credited", what: "Real sales shared out by the model picked at the top.", how: "Sum of credited sales in the table below. Adds up to net sales of orders placed in these dates, except under Triple Attribution.", from: CREDIT },
  blendedRoas: { label: "Blended ROAS", what: "All credited sales for every $1 of all ad spend.", how: "Revenue credited ÷ spend, over every row in the table.", from: CREDIT },
  platformsClaim: { label: "Platforms say", what: "What the ad platforms (Meta, Google, TikTok) say they drove, added together, next to what our model credits those same channels.", how: "Sum of each ad platform's own purchase value. The ratio under it = that sum ÷ our credited sales for the same channels. Klaviyo is left out: it only counts Klaviyo-sent emails.", from: PLAT_CLAIM },

  // ------------------------------------------------------------ journeys
  ordersWithJourney: { label: "Orders with a journey", what: "Orders where our tracking saw at least one visit before the order.", how: "Orders placed in these dates (not cancelled) with a tracked visit in the click window before the order, on any of the shopper's linked browsers.", from: "From our tracking (started Dec 9, 2026). Orders our tracking did not see are shown separately." },
  touchpointsPerOrder: { label: "Touchpoints per order", what: "How many tracked visits came before an average order.", how: "Tracked visits in the click window ÷ orders with a journey." },
  daysFromFirstTouch: { label: "Days from first touch", what: "Average time from the first tracked visit to the order.", how: "Days between the first visit in the click window and the order, averaged over orders with a journey." },
  boughtOnFirstTouch: { label: "Bought on first touch", what: "Orders that came from a single visit.", how: "Orders with exactly one tracked visit ÷ orders with a journey." },
  distinctPaths: { label: "Distinct paths", what: "How many different channel sequences led to orders.", how: "Count of different paths, with back-to-back repeats of the same channel merged." },
  paths: { label: "Most common paths to purchase", what: "The order in which channels were visited before buying.", how: "Each order's tracked visits in the click window, by channel, repeats merged. Share = orders with this path ÷ orders with a journey. Avg days = from first visit to the order." },
  firstLast: { label: "Who starts and who closes", what: "Where journeys begin (rows) and which channel was the last visit before buying (columns).", how: "Count of orders for each first-visit and last-visit channel pair." },

  // ------------------------------------------------------------ customers
  customersOrdered: { label: "Customers who ordered", what: "Different customers with an order in these dates.", how: "Unique Shopify customers with an order placed in these dates (orders without a customer record are left out).", from: ORDER_DAY },
  repeatRateAllTime: { label: "Repeat rate (all time)", what: "The share of all customers who ever ordered twice or more.", how: "Customers with a 2nd order ÷ all customers, all time, picked sales channels, cancelled orders left out." },
  daysTo2nd: { label: "Days to 2nd order", what: "The typical wait between a customer's first and second order.", how: "Median days from first to second order, over every customer who has a second order (all time)." },
  customerCac: { label: "Ad cost per new customer", what: "Ad spend for every new customer.", how: "All ad spend in these dates ÷ new customers in these dates.", from: ADS },
  expectedYearValue: { label: "Expected 1-year value", what: "Average net sales a customer brings in their first year, first order included.", how: "From customers whose first order is over a year old (needs 50). Until there are 50, the 90-day value × 1.6." },
  yearProfitToCac: { label: "1-year profit : CAC", what: "Whether a new customer earns back what it cost to win them within a year.", how: "1-year profit per customer ÷ CAC. Profit here = net sales − product cost − shipping label − payment fee (shipping charged not added). Same 1-year rule as Expected 1-year value." },
  salesCurve: { label: "Sales per customer over time", what: "Average net sales a customer has brought by each point after their first order.", how: "Each point only counts customers whose first order is at least that long ago, so young customers don't pull it down." },
  cohorts: { label: "Monthly cohorts", what: "Customers grouped by the month of their first order, followed month by month.", how: "Sales view: running total of net sales per customer. % view: share of the group that ordered in that month (M0 = the first month)." },
  customerGroups: { label: "Customer groups", what: "Every customer sorted by how recently and how often they buy and how much they spend.", how: "Lost = nothing in a year. Champions = 3+ orders, last within 60 days, top 40% by spend. Loyal = 2+ orders, last within 90 days. At risk = 2+ orders, nothing in 90 days. Then one-order customers by days since: Promising new (≤30), Needs a nudge (≤90), One and done." },

  // ------------------------------------------------------------ lifetime value by source
  ltvCustomers: { label: "New customers counted", what: "New customers old enough to have the full window after their first order.", how: "Customers whose first order (earliest not cancelled, any sales channel) is on a picked sales channel and at least the chosen number of days old." },
  ltvFirstOrder: { label: "First order", what: "Average net sales of the first order.", how: "Net sales of first orders ÷ customers." },
  ltvSales: { label: "Sales by day N", what: "Average net sales per customer within the chosen days, first order included.", how: "All their orders' net sales on the picked sales channels within the window ÷ customers." },
  ltvProfit: { label: "Profit by day N", what: "Average profit per customer within the chosen days, before ad spend.", how: "Net sales + shipping charged − product cost − shipping labels − payment fees, over the window ÷ customers. Products with no cost count as $0." },
  ltvRepeat: { label: "Ordered again", what: "The share who placed another order within the window.", how: "Customers with a 2nd order within the window ÷ customers." },
  ltvMultiple: { label: "Value vs first order", what: "How much more a customer is worth than their first order.", how: "Sales by day N ÷ first order." },
  ltvOrdersEach: { label: "Orders each", what: "Average orders per customer within the window.", how: "Orders within the window ÷ customers." },
  ltvCac: { label: "Ad spend per new customer", what: "Platform spend for every new customer whose first visit came from its ads.", how: "Platform spend ÷ new customers it brought in, counting from the first day the dashboard has its spend." },

  // ------------------------------------------------------------ reorder timing
  reorderProducts: { label: "Products with reorder timing", what: "Products with enough repeat purchases to trust their timing.", how: "Products with at least 20 reorders seen." },
  typicalReorderDays: { label: "Typical days to reorder", what: "How long products usually last, across the trusted products.", how: "The middle value of each product's median days to reorder." },
  dueSoon: { label: "Due soon", what: "Customers whose usual reorder time comes up soon.", how: "Last purchase of a product + that product's days to reorder falls in the chosen next days. Each customer shows once." },
  overdue: { label: "Overdue up to 30 days", what: "Customers past their usual reorder time, by up to 30 days.", how: "Last purchase + days to reorder fell in the last 30 days." },
  daysToReorder: { label: "Days to reorder", what: "How long a product lasts for customers who come back for it.", how: "Median days from one purchase of the product to the same customer's next purchase of it. Gaps under 2 days are left out as top-ups." },
  usualRange: { label: "Usual range", what: "Where the middle half of reorders fall.", how: "25th to 75th percentile of days to reorder." },
  daysPerUnit: { label: "Days per unit", what: "How long one unit lasts.", how: "Days to reorder ÷ how many they bought the time before." },
  usualQty: { label: "Usual quantity", what: "How many units customers usually buy at once.", how: "Median quantity per purchase." },
  rebuy180: { label: "Bought again within 180 days", what: "How many buyers come back for it within six months.", how: "Of customers whose first purchase of it is at least 180 days old, the share who bought it again within 180 days." },
  nextAny: { label: "Next order of anything", what: "How soon buyers place their next order, of any product.", how: "Median days from buying this to the customer's next order." },

  // ------------------------------------------------------------ funnel / site
  visitorBuyerRate: { label: "Visitor → buyer", what: "The share of visitors who bought.", how: "Visitors with a purchase ÷ visitors.", from: "From our tracking, bots left out. Counted on the day the visit started." },
  newVisitorsBought: { label: "New visitors who bought", what: "The share of first-time visitors who bought in these dates.", how: "New visitors with a purchase ÷ new visitors (first seen in these dates).", from: "From our tracking, bots left out." },
  cartsAbandoned: { label: "Carts that never checked out", what: "People who added to cart but never started checkout.", how: "(Visitors who added to cart − visitors who started checkout) ÷ visitors who added to cart.", from: "From our tracking, bots left out." },
  funnelSteps: { label: "Where visitors drop", what: "How many visits reached each step, and how many continued to the next.", how: "Each bar = visits that reached at least that step. Continue = this step ÷ the step before. Checkout steps come from Shopify's checkout pixel.", from: "From our tracking, bots left out. Counted on the day the visit started." },
  funnelBy: { label: "Funnel by", what: "The same steps split by device, channel, landing page and more.", how: "Each column = visits that reached the later step ÷ visits that reached the earlier one. Conversion = purchases ÷ visits. Revenue = order value of those visits." },
  productInterest: { label: "Products: viewed vs added vs bought", what: "Which products people look at but don't buy.", how: "Viewed = visits that opened the product page. Add to cart rate = those visits that added it ÷ viewed. View → purchase = those visits that ended in an order ÷ viewed." },
  landingPages: { label: "Landing pages", what: "How visits do depending on the first page they saw.", how: "Left after one page = one page and under 10 seconds. Added to cart and Visits that bought = share of visits that did it. Sales = order value of those visits." },
  siteSearch: { label: "Site search", what: "What people search for on the store.", how: "No results = searches that found nothing ÷ searches. Then bought = visits with this search that ended in an order ÷ visits with this search." },
  frictionTable: { label: "Friction", what: "Rage clicks, dead clicks and script errors, and whether those visits still bought.", how: "Visits = visits that hit it. Those visits bought = share of them that ended in an order." },

  siteVisits: { label: "Visits", what: "Visits by real people.", how: "A visit ends after 30 minutes without activity. People = different browsers. Recorded = visits with a screen recording.", from: PIXEL },
  siteBought: { label: "Visits that bought", what: "The share of visits that ended in an order.", how: "Visits that reached the order confirmation ÷ visits.", from: PIXEL },
  siteBounce: { label: "Left after one page", what: "Visits that saw one page and left within 10 seconds without doing anything.", how: "Visits with one page and under 10 seconds of activity ÷ visits. Healthy under 55%, problem from 70%.", from: PIXEL },
  siteTime: { label: "Average time on site", what: "Time an average visit spent looking at the site.", how: "Time the tab was open and in front ÷ visits.", from: PIXEL },
  siteRage: { label: "Visits with a rage click", what: "Visits where someone clicked the same spot again and again, usually because it didn't work.", how: "Visits with a rage click ÷ visits. Watch from 2%, problem from 6%.", from: PIXEL },
  siteDead: { label: "Visits with a dead click", what: "Visits where someone clicked something that looked clickable but did nothing.", how: "Visits with a dead click ÷ visits. Watch from 8%, problem from 20%.", from: PIXEL },
  siteErrors: { label: "Visits that hit a script error", what: "Visits where part of the page failed to run.", how: "Visits with a script error ÷ visits. Watch from 5%, problem from 25%.", from: PIXEL },
  siteLcp: { label: "Page load (main content)", what: "How long the main content (usually the main picture) takes to show.", how: "75% of page loads are this fast or faster (Largest Contentful Paint). Fast is 2.5 s or less, slow over 4 s.", from: "Measured in visitors' own browsers. Safari on iPhone doesn't report it." },
  siteFunnel: { label: "Where visitors drop off", what: "How far visits got: engaged, viewed a product, added to cart, started checkout, bought.", how: "Each shape = visits that got at least that far. Under each drop, the pages people were last on before leaving.", from: PIXEL },
  checkoutSteps: { label: "Inside checkout", what: "How far checkouts got, step by step.", how: "Visits that reached each checkout step, as a share of checkouts started. Express payments (Shop Pay, Apple Pay, PayPal) skip middle steps.", from: "From Shopify's checkout pixel. Counted on the day the visit started." },
  pageFlow: { label: "How visitors move through the site", what: "The first four pages of every visit and how the visit ended.", how: "Visits grouped by their 1st to 4th page.", from: PIXEL },
  exitPages: { label: "Last page before leaving", what: "Pages where visits most often ended.", how: "Visits whose last page was this one. The share is of all visits that saw the page. Visits that reached checkout are not counted as leaving.", from: PIXEL },

  rageClicks: { label: "Rage clicks", what: "Times someone clicked the same spot again and again, usually because it didn't respond.", how: "Count of rage clicks. The share is visits with at least one ÷ visits.", from: PIXEL },
  deadClicks: { label: "Dead clicks", what: "Clicks on something that looked clickable but did nothing.", how: "Count of dead clicks. The share is visits with at least one ÷ visits.", from: PIXEL },
  scriptErrors: { label: "Different script errors", what: "How many different errors broke a piece of a page.", how: "Count of distinct error messages. The share is visits that hit at least one ÷ visits.", from: PIXEL },
  siteAverage: { label: "Site average", what: "The share of all visits that bought, to compare the friction lists with.", how: "Visits with an order ÷ visits.", from: PIXEL },

  vitalLcp: { label: "Main content shows (LCP)", what: "When the biggest thing on the page (usually the main picture) appears.", how: "75% of page loads are this fast or faster. Good is 2.5 s or less, poor over 4 s (Google's limits).", from: "Measured in visitors' own browsers. Safari on iPhone doesn't report these." },
  vitalInp: { label: "Reaction to taps and clicks (INP)", what: "How long the page takes to react after a tap or click.", how: "75% of page loads are this fast or faster. Good is 200 ms or less, poor over 500 ms.", from: "Measured in visitors' own browsers. Safari on iPhone doesn't report these." },
  vitalCls: { label: "Page jumping around (CLS)", what: "How much the layout moves while it loads. Lower is steadier.", how: "75% of page loads score this or better. Good is 0.1 or less, poor over 0.25.", from: "Measured in visitors' own browsers. Safari on iPhone doesn't report these." },
  vitalTtfb: { label: "Server response (TTFB)", what: "How long Shopify takes to start sending the page.", how: "75% of page loads are this fast or faster. Good is 800 ms or less, poor over 1.8 s.", from: "Measured in visitors' own browsers. Safari on iPhone doesn't report these." },
  slowPageCost: { label: "Does a slow page cost visits?", what: "Whether visits with a slow first page leave more and add to cart less.", how: "Visits grouped by how long their first page took to show its main content." },

  people: { label: "People", what: "Different visitors in these dates.", how: "Unique browsers with a visit, bots left out.", from: PIXEL },
  firstTimeHere: { label: "First time here", what: "The share of visitors who had never been on the site before.", how: "Visitors first seen in these dates ÷ visitors.", from: PIXEL },
  peopleCarted: { label: "Put something in the cart", what: "The share of visitors who added to cart.", how: "Visitors who added to cart ÷ visitors.", from: PIXEL },
  peopleBought: { label: "Bought", what: "The share of visitors who placed an order.", how: "Visitors with an order ÷ visitors.", from: PIXEL },
  peopleKnown: { label: "We know who they are", what: "Visitors we can link to an email or customer.", how: "Visitors who gave an email or ordered before ÷ visitors.", from: PIXEL },
  // ------------------------------------------------------------ pages (Website > Pages)
  pagesVisitors: { label: "Visitors", what: "Different people who opened this page (or any page of this type).", how: "Unique browsers with at least one view of the page in these dates.", from: PIXEL },
  pagesVisits: { label: "Visits", what: "Visits that opened this page at least once. A visit that opened three product pages counts once for Product pages.", how: "Visits with a view of the page. Page views (every load, also reloads) are shown underneath.", from: PIXEL },
  pagesAtc: { label: "Added to cart here", what: "Of the visits that saw this page, the share that put something in the cart while on it.", how: "Visits with an add to cart sent from this page ÷ visits that saw the page. A cart that slides out on this page counts for this page.", from: PIXEL },
  pagesBought: { label: "Bought in that visit", what: "Of the visits that saw this page, the share that ended with an order (before or after this page).", how: "Visits that placed an order ÷ visits that saw the page.", from: PIXEL },
  pagesExitRate: { label: "Left the site after this page", what: "Of this page's visitors, how many left the whole site right after it, without buying.", how: "Visits whose last page was this page and that didn't buy ÷ visits that saw the page.", from: PIXEL },
  pagesExitShare: { label: "Share of everyone who left", what: "Of all the visits that left the website without buying, the share that left from this page. Shows where the site loses the most people.", how: "Visits that left without buying from this page ÷ all visits that left without buying (every page added together is 100%).", from: PIXEL },
  pagesBounce: { label: "Came and left", what: "Visits that came to the site on this page and left without opening any other page.", how: "Visits whose first and only page was this one ÷ visits that came to the site on this page.", from: PIXEL },
  pagesEntered: { label: "Came to the site here", what: "Visits whose first page was this page (an ad, email or search sent them here).", how: "Visits whose first page was this page ÷ visits that saw the page.", from: PIXEL },
  pagesTime: { label: "Time on page", what: "How long a typical visitor had the page open in front of them. Half spent less, half more.", how: "The middle value (median) of time per visit on the page, counting only time the tab was showing. A page left open in another tab doesn't count. Average shown underneath.", from: PIXEL },
  pagesRage: { label: "Rage clicks", what: "Visits where someone hammered the same spot on this page.", how: "Visits with at least one rage click (several quick clicks in one place) while the page was open.", from: PIXEL },
  pagesDead: { label: "Dead clicks", what: "Visits where someone clicked something on this page that did nothing.", how: "Visits with at least one click that got no reaction from the page.", from: PIXEL },
  pagesScroll: { label: "Scrolled", what: "How far down the page visitors went, on average.", how: "The deepest point each visit reached, as a share of the page's height, averaged. The share that reached the bottom (90%+) is shown underneath.", from: PIXEL },
  visitorsPeople: { label: "People", what: "Different visitors in these dates who match the filters picked on this page.", how: "Unique browsers with a visit that matches the filters. Click to show everyone again.", from: PIXEL },
  visitorsProduct: { label: "Viewed a product", what: "People who opened at least one product page.", how: "People whose furthest step in any matching visit was a product view or further. The share is of People. Click to list only them.", from: PIXEL },
  visitorsCart: { label: "Added to cart", what: "People who put something in the cart.", how: "People whose furthest step in any matching visit was add to cart or further. The share is of People. Click to list only them.", from: PIXEL },
  visitorsCheckout: { label: "Reached checkout", what: "People who started checkout.", how: "People whose furthest step in any matching visit was starting checkout or further. The share is of People. Click to list only them.", from: PIXEL },
  visitorsBought: { label: "Bought", what: "People who placed an order on the website during a visit.", how: "People with a matching visit that ended in an order. One person can place more than one order, so this can be lower than the order count on Home. The share is of People.", from: PIXEL },
  visitorsAttention: { label: "Worth a look", what: "Groups of visitors that may need you: people who carted but did not buy, people who rage-clicked, and past customers who came back.", how: "Carted, didn't buy = added to cart in a matching visit but bought in none. Rage-clicked = clicked the same spot again and again. Past customers = linked to a Shopify customer whose first order was before these dates.", from: PIXEL },
  visitorsSources: { label: "Where they came from", what: "How people got to the site in these dates. Click a row to show only them.", how: "People by the marketing channel of the link each visit arrived on. Someone who came twice from different channels counts under both, so rows can add up to more than People.", from: PIXEL },
  visitorsLandings: { label: "Where they landed", what: "The first page people saw. Click a row to show only them.", how: "People by the page each visit started on (address without the part after ?).", from: PIXEL },
  visitorsGeo: { label: "Where they are", what: "Country and device of the visitors. Click a row or a device to show only them.", how: "Country from the visitor's internet address; device from their browser. Tablets count as phones.", from: PIXEL },
  visitorsHours: { label: "When they visit", what: "What time of day the matching visits started, in store time.", how: "Visits by the hour they started (New York time).", from: PIXEL },
  visitorsList: { label: "Visitors", what: "Everyone who matches the filters, most recent first. Click a person to watch their latest recording, see all their visits, their customer record or their order.", how: "Names are shown for shoppers linked to a Shopify customer; everyone else gets a made-up name that stays the same for that browser. Squares: one per visit, coloured by how far it got.", from: PIXEL },

  // ------------------------------------------------------------ products
  productsSold: { label: "Products sold", what: "Different products with a sale or refund in these dates.", how: "Count of products in the table (top 200).", from: LEDGER },
  productMargin: { label: "Gross margin (products)", what: "What is left of product sales after product cost.", how: "(Net sales − COGS) ÷ net sales. Shipping is not included here. Products with no cost count as $0 cost.", from: LEDGER },
  top3Share: { label: "Top 3 products share", what: "How much of net sales comes from the three biggest products.", how: "Net sales of the top 3 products ÷ net sales of all products.", from: LEDGER },
  productOrders: { label: "Orders", what: "Orders in these dates that included the product.", how: "Orders where the product was sold (refund-only lines don't count).", from: LEDGER },
  productNewOrders: { label: "New-customer orders", what: "The share of the product's orders that were a customer's first order.", how: "First orders with the product ÷ orders with the product." },
  productReorder: { label: "Buyers who reordered", what: "The share of the product's buyers who ordered again (anything, any time).", how: "Buyers in these dates with another order ÷ buyers." },
  productViews: { label: "Views", what: "Visits that opened the product page.", how: "Visits with a product view.", from: PIXEL },
  productAtc: { label: "Add to cart", what: "The share of product-page visits that added it to the cart.", how: "Visits that added it ÷ visits that viewed it.", from: PIXEL },
  stock: { label: "Stock", what: "Units in stock now, all variants together.", how: "Shopify inventory, summed over variants." },
  firstProducts: { label: "First product a new customer buys", what: "What new customers start with, and whether they come back.", how: "New customers whose first order in these dates had the product. Came back = placed any later order. Lifetime sales = average net sales of all their orders (not cancelled), any sales channel." },
  boughtTogether: { label: "Bought together", what: "Pairs of products that often end up in the same order.", how: "Orders in these dates (not cancelled) with both products.", from: ORDER_DAY },

  // ------------------------------------------------------------ email & SMS page
  sends: { label: "Sends", what: "Messages delivered.", how: "Everyone Klaviyo and Shopify Email sent a message to, once per message.", from: EMAILS },
  openRate: { label: "Open rate", what: "The share of emails opened.", how: "Unique opens ÷ sends. Apple Mail opens emails by itself, so this reads high.", from: EMAILS },
  clickRate: { label: "Click rate", what: "The share of messages where someone clicked a link.", how: "Unique clicks ÷ sends.", from: EMAILS },
  unsubRate: { label: "Unsubscribe rate", what: "The share of messages that led to an unsubscribe.", how: "Unsubscribes ÷ sends.", from: EMAILS },
  klaviyoClaim: { label: "Klaviyo says it drove", what: "Sales Klaviyo gives itself.", how: "Klaviyo's conversion value: orders within its attribution window after an open or click (opens count).", from: `${KLAVIYO} ${PLAT_CLAIM}` },
  weCredit: { label: "We credit", what: "The part of real sales our model gives to email or SMS.", how: "Each order's net sales × the share of credit email or SMS gets.", from: CREDIT },
  creditedPer1000: { label: "Credited per 1,000 sends", what: "Sales our model credits for every 1,000 messages.", how: "We credit ÷ sends × 1,000." },
  shareOfNetSales: { label: "Share of net sales", what: "How much of all net sales our model gives to this channel.", how: "We credit ÷ net sales of the picked sales channels." },
  klaviyoOrders: { label: "Orders (Klaviyo)", what: "Orders Klaviyo gives to this message.", how: "Klaviyo's conversions on its own attribution rules.", from: KLAVIYO },
  klaviyoRevenue: { label: "Revenue (Klaviyo)", what: "Sales Klaviyo gives to this message.", how: "Klaviyo's conversion value on its own attribution rules.", from: KLAVIYO },
  klaviyoPer1000: { label: "Per 1,000 sends", what: "Klaviyo's revenue for every 1,000 messages.", how: "Revenue (Klaviyo) ÷ sends × 1,000." },

  // ------------------------------------------------------------ creative
  adsWithSpend: { label: "Ads with spend", what: "Ads that spent money in these dates.", from: ADS },
  creditedRoas: { label: "Credited ROAS", what: "Sales credited to these ads for every $1 spent on them.", how: "Sum of sales credited ÷ sum of spend, over the ads shown.", from: CREDIT },
  winners: { label: "Winners", what: "Ads with ROAS 30% or more above the average of the ads shown (and $50+ spend)." },
  tiring: { label: "Tiring or losing", what: "Ads whose CTR fell 30%+ from their first 7 days to their last 7, or whose ROAS is under half the average.", how: "Only ads with $50+ spend. The spend below is what those ads spent." },

  // ------------------------------------------------------------ channel pages
  visits: { label: "Visits", what: "Visits that came from this channel.", how: "Visits whose source was this channel.", from: PIXEL },
  costPerNewCustomer: { label: "Cost per new customer", what: "Spend for every credited new customer.", how: "Spend ÷ new-customer orders credited.", from: CREDIT },
  ordersPerVisit: { label: "Orders per visit", what: "How often a visit from this channel turns into an order.", how: "Credited orders whose visit our tracking saw ÷ visits our tracking saw. Orders known only from Shopify's visit record are left out, so both sides count the same visits." },
  timeToOrder: { label: "Time to order", what: "How long this channel's customers took from their first visit to ordering.", how: "Days from the first known visit (our tracking, or Shopify's record of the visit) to the order. Median across orders, one count per order; the average is shown below it. Orders with no known visit are left out." },
  avgOrderCredited: { label: "Average order credited", what: "Average credited sales per credited order.", how: "Sales credited ÷ orders credited." },
  byDay: { label: "By day", what: "Spend and sales credited for each day.", how: "Spend by the day the platform shows it; sales credited on the order date." },

  // ------------------------------------------------------------ live
  liveNow: { label: "On site now", what: "People with activity on the site in the last 5 minutes (or 30, if you switch the window).", how: "Visits whose last page view, click or step was inside the window.", from: LIVE },
  liveBrowsing: { label: "Just looking", what: "People on the site now who haven't opened a product yet.", how: "Live visits that reached the home page, a collection or another page, but no product page.", from: LIVE },
  liveProduct: { label: "Looking at products", what: "People on the site now who opened a product but haven't added anything to the cart.", how: "Live visits whose furthest step is a product view.", from: LIVE },
  liveCart: { label: "Have a cart", what: "People on the site now with something in the cart who haven't started checkout.", how: "Live visits whose furthest step is add to cart or viewing the cart, with no order yet.", from: LIVE },
  liveCheckout: { label: "In checkout", what: "People on the site now who started checkout and haven't bought yet.", how: "Live visits that started checkout and have no order yet. The cart value is what the checkout showed.", from: LIVE },
  liveBought: { label: "Bought this visit", what: "People still on the site who already placed an order during this visit.", how: "Live visits with an order.", from: LIVE },
  liveOrders: { label: "Orders today", what: "Orders placed since midnight (store time) in the sales channels picked at the top, and how that compares with a usual day by this time.", how: "Counted exactly like Home and Shopify's sales report: orders placed today, and total sales (incl. shipping and tax, less refunds made today). Test orders are left out. The usual day is the average of the same weekday over the last 4 weeks.", from: "From Shopify, as orders arrive." },
  livePace: { label: "Today vs a usual day", what: "Running total since midnight compared with a usual day at the same time, and where today is heading.", how: "Usual day = average of the same weekday over the last 4 weeks (visits: every day we have, until there are 2 weeks of visit data). The end-of-day estimate scales today's total by how much of a usual day is normally done by now.", from: "Orders and sales from Shopify, only the sales channels picked at the top; visits from our tracking." },
  livePeople: { label: "People on the site", what: "Everyone on the site in the window, newest activity first. Click a person to see what they've done, watch their recording or open their history.", how: "Names are shown for past customers we recognise; everyone else gets a made-up name that stays the same for that browser.", from: LIVE },
  livePages: { label: "Pages people are on", what: "The page each person on the site has open (their latest page).", how: "Count of live visits by their latest page.", from: LIVE },
  liveSources: { label: "Where they came from", what: "How the people on the site now got here.", how: "Live visits by the marketing channel of the link they arrived on.", from: LIVE },
  liveGeo: { label: "Where they are", what: "Country and device of the people on the site now.", how: "Country from the visitor's internet address; device from their browser.", from: LIVE },
  liveJustBought: { label: "Orders as they come in", what: "Today's orders, newest first, with how the shopper got here when our tracking saw the visit.", how: "Orders placed today in the sales channels picked at the top ($0 orders left out). Website orders are linked to the visit that placed them.", from: "From Shopify, as orders arrive; visits from our tracking." },
  groupBreakdown: { label: "Breakdown of several visits", what: "One written account across visits you picked: the main reasons people didn't buy, which visits each reason applies to, and what to fix first.", how: "Claude reads each visit the same way as a single breakdown (a visit that already has its own breakdown is reused, which keeps the cost down) and looks for what they have in common. Names, emails, phone numbers and addresses are never sent. Up to 20 visits at a time; costs about 6 cents plus a little over 1 cent per visit (about 18 cents for 10).", from: PIXEL },
  visitBreakdown: { label: "Visit breakdown", what: "A written account of one visit: what the shopper did, what went wrong, and what to fix.", how: "Claude reads the screen recording (as text: what was on each page, every click, popup and pause), every step our tracking logged, the shopper's other visits and orders, and how the same pages and errors do for everyone else. Names, emails, phone numbers and addresses are never sent. Runs only when someone presses the button; each one costs roughly 12 to 16 cents on the store's Claude account.", from: PIXEL },
  worthAnalyzing: { label: "Worth analyzing", what: "Recorded visits where something probably went wrong, picked by simple rules, that don't have a breakdown yet.", how: "Any of: checkout showed an error, left at checkout, a page error right after a click, a past customer left without buying, clicked the same spot over and over, left with a cart after 30+ seconds, search found nothing, browsed 3+ minutes without adding to cart. Sorted with the most telling first.", from: PIXEL },
  liveAttention: { label: "Worth a look", what: "Things happening right now that may need you: people in checkout, people rage-clicking, past customers back on the site.", how: "Counted from the people on the site in the window.", from: LIVE },

  // ------------------------------------------------------------ data health
  orderMatch: { label: "Orders matched to a tracked visitor", what: "How many Online Store orders our tracking can tie to a visit. Higher means better attribution.", how: "Online Store orders in the last 7 days with a tracked visitor ÷ all Online Store orders in the last 7 days. Target above 90%." },
  eventsReceived: { label: "Events received", what: "Everything our tracking received: page views, clicks, cart and checkout steps.", how: "Count of events in the window." },
  botsRemoved: { label: "Bot and scraper sessions removed", what: "The share of visits left out because they look like bots (or are the team's own visits).", how: "Visits with a bot score of 70% or more, plus team visits, ÷ all visits, last 7 days." },
  botScore: { label: "Bot score", what: "How likely a visit is a bot, from 1% to 99%. A visit is counted only once the visitor does something only a person does: moves the mouse, touches the screen, scrolls with the wheel or a finger, or types (or adds to cart, checks out, gives an email). Bots that load pages never do, so they are never counted. Visits at 70% or more are left out too; 40-69% are counted but flagged.", how: "Points for bot-like signs (calls itself a bot or scraping tool, never sent the signals every real browser sends when a page is left, one of many look-alike visitors that did nothing, an out-of-date Chrome, outside the US) and points off for what people do (moving the mouse, clicking, adding to cart, buying, coming from an email or an ad tap in the Facebook app, coming back). Worked out when the visit starts and again once it has ended." },
  lastEvent: { label: "Last event", what: "When our tracking last received anything, so you can tell it's working.", how: "The hour of the newest event (Eastern)." },

  // ------------------------------------------------------------ tracking page
  trackVisitors: { label: "Visitors, last 30 days", what: "Different browsers our tracking saw in the last 30 days, and their visits.", how: "Unique visitors with a visit in the last 30 days, known bots left out.", from: "From our tracking." },
  knownByEmail: { label: "Known by email", what: "Visitors we can link to an email address.", how: "Visitors in the last 30 days with an email on file ÷ visitors.", from: "From our tracking." },
  browsersJoined: { label: "Browsers joined to another", what: "Visitors recognised as the same shopper on another browser or device.", how: "Visitors in the last 30 days whose person has more than one browser.", from: "From our tracking." },
  onSafari: { label: "On Safari or iPhone", what: "Visitors on Apple's browser, which forgets our ID after 7 days without a visit.", how: "Safari/iPhone visitors ÷ visitors, last 30 days.", from: "From our tracking." },
  peopleWithEmail: { label: "People with an email, all time", what: "Shoppers our tracking has an email for.", how: "Count of people with an email, all time." },

  // ------------------------------------------------------------ record pages
  customerPaid: { label: "Customer paid", what: "What the customer was charged, as Shopify shows it.", how: "Total paid, including shipping and tax.", from: "From Shopify's payment record for this order." },
  refunded: { label: "Refunded", what: "Money paid back to the customer.", how: "Refunds Shopify has recorded on this order.", from: "From Shopify." },
  netPayment: { label: "Net payment", what: "What the store kept from the customer's payment.", how: "Customer paid − refunded." },
  orderShipping: { label: "Shipping cost", what: "What the store paid for this order's shipping label.", how: "The price of the label in Veeqo, read through Inventory Hub. The carrier's later corrections are not on single orders; they are in Shipping cost on Home." },
  orderCosts: { label: "Costs on this order", what: "What this order cost the business.", how: "Product cost + shipping label + payment fee + marketplace fee." },
  orderProfit: { label: "Order profit (before ads)", what: "What this order earned before ads and overheads.", how: "Net sales + shipping charged − product cost − shipping label − payment fee − marketplace fee." },
  lifetimeNet: { label: "Lifetime net sales", what: "Everything this customer bought, after discounts and refunds.", how: "Net sales of all their orders (not cancelled), all sales channels." },
  lifetimeProfit: { label: "Lifetime profit", what: "What this customer earned the business before ads and overheads.", how: "Net sales + shipping charged − product cost − shipping labels − payment fees, over all their orders (not cancelled)." },
  firstCameFrom: { label: "First came from", what: "The channel credited with this customer's first order.", how: "The channel with the most credit on their first order (not cancelled), by the model picked at the top." },
  productRevenue: { label: "Revenue", what: "This product's sales after line discounts.", how: "Price × quantity − line discounts, on orders placed in these dates that were not cancelled. Refunds are not taken off here (the Products list does take them off).", from: ORDER_DAY },
  productGrossProfit: { label: "Gross profit", what: "This product's sales less its cost.", how: "Revenue − unit cost × units. Lines with no cost count as $0.", from: ORDER_DAY },
  productUnits: { label: "Units sold", what: "Units of this product on orders placed in these dates (not cancelled).", how: "Sum of quantities. Refunds are not taken off.", from: ORDER_DAY },
  productRecMargin: { label: "Margin", what: "Gross profit as a share of the product's revenue.", how: "Gross profit ÷ revenue." },

  // ------------------------------------------------------------ product page: profit and pricing (lib/product-math.ts)
  productUnitsNet: { label: "Units sold", what: "Units of this product sold in these dates, less units returned. Same as the Products list.", how: "Units sold − units returned.", from: LEDGER },
  productNetSales: { label: "Net sales", what: "This product's sales after discounts and refunds. Same as the Products list.", how: "Full price × units − discounts − refunds.", from: LEDGER },
  productProfitUnit: { label: "Profit per unit", what: "What one unit leaves after every cost the dashboard knows about, ads included, before overheads.", how: "Average price paid + shipping the buyer paid − product cost − shipping label − payment fee − marketplace fee − ad cost, per unit sold. A unit is one item as it sells (a 3-pack is one unit).", from: "Sales from Shopify's per-product sales records (day of the sale or refund); order costs from orders placed in these dates, shared over each order's items (label by units, fees by what was paid); ad cost shared out by our attribution." },
  productMarginUnit: { label: "Margin after ads", what: "Profit per unit as a share of the average price paid.", how: "Profit per unit ÷ average price paid." },
  productRebuy: { label: "Buy it again", what: "How many buyers came back for this same product within 6 months of first buying it.", how: "Of buyers whose first purchase of it is at least 180 days old, the share who bought it again within 180 days (a second order under 2 days later is a top-up and doesn't count). Same rule as Reorder timing.", from: "All orders on record (not cancelled, picked sales channels)." },
  unitFullPrice: { label: "Full price", what: "The average price on the order before any discount.", how: "Price × quantity ÷ units sold.", from: LEDGER },
  unitDiscount: { label: "Discounts", what: "Average discount per unit: codes, bundle deals and automatic discounts.", how: "Discounts on this product ÷ units sold.", from: LEDGER },
  unitRefunds: { label: "Refunds", what: "Money refunded on this product, spread over every unit sold.", how: "Refunded value ÷ units sold.", from: LEDGER },
  unitNetPrice: { label: "Average price paid", what: "What a buyer really paid for one unit, after discounts and refunds.", how: "Net sales ÷ units sold.", from: LEDGER },
  unitShipCharged: { label: "Shipping the buyer paid", what: "Shipping the buyer paid when they ordered only this product.", how: "Shipping charged on orders with only this product ÷ this product's units in them. With fewer than 5 such orders: its share of mixed orders' shipping.", from: ORDER_DAY },
  unitCost: { label: "Product cost", what: "What one unit costs to make or buy.", how: "Unit cost on the order date (Inventory Hub, or what you entered on the Costs page). Units refunded before they shipped or put back in stock carry no cost.", from: "Inventory Hub cost history, per SKU." },
  unitShipping: { label: "Shipping label", what: "What it costs to ship one unit on its own: the label of orders that had only this product. Orders that also had other items are left out, because splitting their box would make it look cheaper than it is.", how: "Label cost of orders with only this product ÷ this product's units in them. With fewer than 5 such orders it's an estimate: its share of mixed orders' labels, split by what each item in the box costs to ship on its own (not by item count).", from: "Veeqo, or Inventory Hub's label cost, on orders placed in these dates." },
  unitPayFee: { label: "Payment fee", what: "Card processing fee when the order has only this product (the fixed part of the fee is paid once per order).", how: "Payment fees of orders with only this product ÷ this product's units in them. With fewer than 5 such orders: its share of the order's fee by what was paid.", from: "Shopify Payments' actual fee per order, else the payment fee rule on the Costs page." },
  unitChanFee: { label: "Marketplace fee", what: "Commission the marketplace keeps (Faire, Target+, Temu and so on), shared over the items by what was paid.", how: "Order marketplace fee × this item's share of the order, per unit.", from: "Faire's own figure on each order; other marketplaces from their fee rule on the Costs page, once entered." },
  unitAds: { label: "Ad cost", what: "This product's fair share of ad spend.", how: "Each ad channel's spend in these dates is shared over the orders our attribution credits to it, by sales; this product carries its share of those orders. Shop Campaigns are paid per sale on the Shop app, so they're shared over Shop orders. Spend with nothing credited to it is spread over every order by sales.", from: "Ad spend from each platform and the Costs page; credit from the attribution model picked at the top." },
  unitProfitBeforeAds: { label: "Profit before ads", what: "What one unit leaves before ad spend.", how: "Average price paid + shipping the buyer paid − product cost − shipping label − payment fee − marketplace fee." },
  priceSim: { label: "Try a different price", what: "What one unit would leave if the price changed, all else the same.", how: "Price paid × (1 + change). Discounts stay the same share of the price, fees move with the price (they are a share of what the buyer pays), product cost, shipping and ad cost per unit stay the same. Units needed = today's profit per unit ÷ the new profit per unit." },
  breakEven: { label: "Lowest price that still makes money", what: "The average price paid at which one unit makes $0 after every cost, ads included.", how: "(Product cost + shipping label + ad cost − shipping the buyer paid × (1 − fee rate)) ÷ (1 − fee rate)." },
  channelEconomics: { label: "Profit per unit by sales channel", what: "The same per-unit numbers for each place the product sells, so wholesale, marketplaces and the store can be compared.", how: "As Profit per unit, for each sales channel. Every sales channel is listed, including ones left out of the totals above." },
  priceVsCost: { label: "Price paid vs cost, by month", what: "Whether the price people pay is drifting, and how much room is left above product cost.", how: "Net sales ÷ units sold, and product cost ÷ units sold, for each month.", from: LEDGER },
  repeatCurve: { label: "Bought it again within", what: "How fast buyers come back for this product, and for anything at all.", how: "For each window: of buyers whose first purchase of it is at least that old, the share who bought it again (or placed any order) within it. A second order under 2 days later is a top-up and doesn't count.", from: "All orders on record (not cancelled, picked sales channels)." },
  nextProducts: { label: "What they buy next", what: "What's in a buyer's next order after they first buy this product.", how: "For each buyer, the order after their first purchase of it; share = buyers whose next order had the product ÷ buyers with a next order.", from: "All orders on record (not cancelled, picked sales channels)." },
  productLtv: { label: "First-year value of customers who start here", what: "What customers whose first order had this product spent in their first year, next to every new customer.", how: "Net sales of all their orders in the 365 days from the first order ÷ customers. Customers whose first order was 1 to 2 years ago, so everyone has a full year." },
  newBuyerShare: { label: "Bought by new customers", what: "The share of units that went to people placing their first order.", how: "Units on first orders ÷ units, orders placed in these dates.", from: ORDER_DAY },
  discountShare: { label: "Sold with a discount", what: "How often this product sells below full price, and how deep the discount is.", how: "Units on lines with a discount ÷ units; average discount = discounts ÷ full-price value. Codes = the most used codes on orders where this product was discounted.", from: ORDER_DAY },
  productTotalSales: { label: "Total sales", what: "What customers paid for this product in these dates, after discounts and returns (before shipping). The same figure as Shopify's Total sales for the product.", how: "Full price × units − discounts − returns. Shopify adds tax on the product, which this store almost never charges (under 0.2% of sales), so it is left out.", from: LEDGER },
  productOrdersWith: { label: "Orders", what: "Orders placed in these dates that had this product, the way Shopify counts them.", how: "Orders with at least one line of this product, counted on the day the order was placed.", from: ORDER_DAY },
  productOrderBuyers: { label: "Buyers", what: "Different people who ordered it in these dates.", how: "Customers with an order that had it in these dates; a guest checkout counts as one buyer." },
  productOrdersPerBuyer: { label: "Orders per buyer", what: "How often the same person ordered it in these dates.", how: "Orders with it ÷ buyers. 1.0 means nobody ordered it twice in these dates." },
  productUnitsPerOrder: { label: "Units per order", what: "How many of it people take at once.", how: "Units of this product ordered ÷ orders that had it (before returns)." },
  productOrderAov: { label: "Average order with it", what: "The size of a whole order that has this product, everything in it.", how: "Net sales of those orders (every product, after discounts, before shipping and tax) ÷ those orders worth more than $0. Compare with Average order on the Orders page." },
  productOrderShare: { label: "Share of all orders", what: "How many of the store's orders had this product.", how: "Orders with it ÷ every order in these dates and sales channels (Home's Orders)." },
  productBoughtBefore: { label: "Bought it before", what: "Orders from people who had already bought this product before.", how: "Orders whose customer has an earlier order with it (any time, picked sales channels, not cancelled) ÷ orders with it. Guest checkouts can't be told apart and count as first time." },
  productDaysSince: { label: "Days since last time", what: "For people buying it again: how long since they last bought it.", how: "Days between this order and the same customer's latest earlier order with it. Middle value over the repeat orders in these dates." },
  productBuyers: { label: "Buyers, all time", what: "Everyone who has bought this product.", how: "Customers with an order that had it (not cancelled), all time, picked sales channels." },
  topBuyers: { label: "Top buyers", what: "The customers who bought the most of this product.", how: "Units bought, all time, picked sales channels (not cancelled)." },

  // ------------------------------------------------------------ cost checks
  veeqoBoth: { label: "Orders both report", what: "Orders where Veeqo and Inventory Hub both have a label cost.", how: "Count, and how many agree to the cent." },
  veeqoTotal: { label: "Total on those orders", what: "Label cost on the orders both report, Veeqo's figure vs Inventory Hub's.", how: "Sum of Veeqo label prices; the difference is shown as a %." },
  onlyVeeqo: { label: "Only Veeqo has a cost", what: "Orders with a Veeqo label and no Inventory Hub cost." },
  onlyHub: { label: "Only Inventory Hub has a cost", what: "Orders with an Inventory Hub cost and no Veeqo label (shrinks while Veeqo's history loads)." },
} satisfies Record<string, Term>;

// The per-platform Summary cards (Meta, Google Ads, TikTok), worded the same way for each.
const PLATFORMS = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" } as const;
type PlatformKey = `${keyof typeof PLATFORMS}${"Spend" | "Roas" | "Revenue" | "PlatRoas" | "PlatRevenue" | "PlatPurchases" | "Cpm" | "Ctr" | "Cpc" | "Impressions" | "Clicks"}`;
const platform = Object.fromEntries(Object.entries(PLATFORMS).flatMap(([p, L]) => {
  const own = `Every order placed in these dates, credited from our tracking's visits (or Shopify's record of the visit when our tracking missed it). Counted on the order date; refreshed every hour.`;
  return [
    [`${p}Spend`, { label: `${L} spend`, what: `What was spent on ${L} ads.`, how: `Spend reported by ${L}.`, from: ADS }],
    [`${p}Revenue`, { label: `${L} revenue (our model)`, what: `Real sales our model credits to ${L} ads.`, how: `Each order's net sales × the share of credit ${L} ads get (our model, 30-day clicks).`, from: own }],
    [`${p}Roas`, { label: `${L} ROAS (our model)`, what: `Sales our model credits to ${L} for every $1 spent there.`, how: `${L} revenue (our model) ÷ ${L} spend in these dates.`, from: own }],
    [`${p}PlatRevenue`, { label: `${L} revenue (platform-reported)`, what: `Purchase value ${L} reports for its own ads.`, how: p === "meta" ? "Meta's purchase value, 7-day click + 1-day view." : p === "google" ? "Google's purchase conversion value, by conversion date." : "TikTok's complete-payment value.", from: PLAT_CLAIM }],
    [`${p}PlatRoas`, { label: `${L} ROAS (platform-reported)`, what: `ROAS as ${L} reports it. Usually higher than ours; compare models on the Attribution page.`, how: `${L}'s own purchase value ÷ ${L} spend.`, from: PLAT_CLAIM }],
    [`${p}PlatPurchases`, { label: `${L} purchases (platform-reported)`, what: `Purchases ${L} reports for its own ads.`, from: PLAT_CLAIM }],
    [`${p}Cpm`, { label: `${L} CPM`, what: "The cost of 1,000 ad views.", how: "Spend ÷ impressions × 1,000.", from: ADS }],
    [`${p}Ctr`, { label: `${L} CTR`, what: "The share of ad views that led to a click.", how: p === "meta" ? "Link clicks ÷ impressions." : "Clicks ÷ impressions.", from: ADS }],
    [`${p}Cpc`, { label: `${L} CPC`, what: "The cost of one click.", how: p === "meta" ? "Spend ÷ link clicks." : "Spend ÷ clicks.", from: ADS }],
    [`${p}Impressions`, { label: `${L} impressions`, what: "How many times the ads were shown.", from: ADS }],
    [`${p}Clicks`, { label: `${L} clicks`, what: "Clicks on the ads.", how: p === "meta" ? "Link clicks." : "Clicks as the platform counts them.", from: ADS }],
  ];
})) as Record<PlatformKey, Term>;

export const GLOSSARY = { ...base, ...platform } as Record<keyof typeof base | PlatformKey, Term>;
export type TermKey = keyof typeof GLOSSARY;

/** True when `k` names a glossary entry (for keys that come from data, like Summary card keys). */
export const isTerm = (k: string): k is TermKey => k in GLOSSARY;

/** The explanation as one plain line, for places that need text (the question panel's notes on each metric). */
export function termText(k: TermKey): string {
  const t = GLOSSARY[k];
  return [t.what, t.how, t.from].filter(Boolean).join(" ");
}
