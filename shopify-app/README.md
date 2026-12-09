# Syruvia Analytics Shopify app

A small custom app that holds the thank-you page survey ("How did you first hear
about us?"). Answers go to `https://t.syruvia.com/api/survey` and feed the House
attribution model.

Deploy (needs a Shopify Partner / Dev Dashboard login with access to the store):

    cd shopify-app
    npm install
    npx shopify app config link     # pick or create "Syruvia Analytics"
    npx shopify app deploy

Then in Shopify admin: Settings > Checkout > Customize > Thank you page > Add app
block > "Post-purchase survey", and save.
