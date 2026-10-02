# YeneLoot manual workflow

All four selected improvements are implemented. The website collects requests and prepares the conversation; you still check availability, payment and delivery manually. Telegram opens a prepared message and the customer presses Send. No bot messages or transfers happen automatically.

## 1. Approve availability before payment

Open an order from **Admin → Review requests**. Check the item, recipient ownership, region and delivery method, then select **Approve availability**. The saved price stays fixed. Payment instructions unlock once approval and any required friend-request steps are complete.

Unpaid approval expires after 24 hours by default. Change this and the customer-facing messages under **Settings → Availability approvals**. Expiry asks the owner to recheck availability; it does not erase a verified payment. If an item cannot be supplied, add a customer-facing reason and select **Mark unavailable**. Submitted payments must be checked first; paid orders use the refund flow.

## 2. One cart request and one Telegram summary

Customers add games, Fortnite gifts or service packages, enter gaming identities once, confirm the account and submit one request. The cart supports 20 unique products for one recipient. Every item has its own order number, immutable price, requirements, approval, payment, delivery status and refunds.

The private request page prepares a single message with all items. The owner opens the grouped request in Admin, reviews each item, then opens an item for detailed work. The customer uses **View steps** to see each item's assigned seller and payment instructions. A completed or unavailable item does not close the other items. Payments currently remain per item; there is no automatic combined-payment allocation.

## 3. One daily work queue

Admin home groups open items into availability review, seller assignment, waiting for customer, friendship checks, payment review, ready to deliver, and problems/refunds. Submitted payments take priority over an expired approval. Search by order, customer or product. Each card opens the next step; grouped items also link to their parent request.

The order page puts approval, copyable account details, assignment and fulfillment controls first. **More actions, refunds and notes** contains exceptions and shows only fields relevant to the selected action. Analytics and historical records remain available.

## 4. Remember verified friendships

A manual friendship verification saves the recipient–seller pair and region. A later order can suggest the same seller, but does not automatically verify the new recipient or skip checks. Confirm in Epic that this is the same recipient and that the relationship remains active, then select **Reconfirm saved friendship**.

Changing sellers still requires explicit reassignment; the old seller's timer cannot be reused for another account. **Admin → Saved friendships** supports search and revocation with confirmation and a reason. Revocation invalidates matching open orders' friendship checks while preserving completed orders and audit history. Name matches are suggestions, not authenticated customer identities.

## Owner setup

Set the real Telegram username under **Settings → Communication**, add actual sellers under **Epic Accounts**, and enter payment accounts under **Settings → Payments**. The admin setup panel links to missing configuration. Sample contacts remain disabled until configured.

## Mobile use

Use bottom navigation for daily work; **More** opens all tools permitted by the staff role. Tables become labelled cards, editing forms open as scrollable sheets, and account/reference copy buttons remain within the order workflow. The storefront has its own navigation and persistent cart. Fortnite starts at two columns on phones and six on desktop; category filters and **Show more items** keep the full inventory manageable.
