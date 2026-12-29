# Replay helper

Chrome doesn't let a web page open an incognito window. This small extension does it for the Replay
button on a recording (src/components/site/ReplayInStore.tsx). It can only open `https://syruvia.com`
replay links, only when the dashboard asks, and needs no permissions.

After changing it, pack it again (a test compares the two):

    cd helper && rm -f ../public/app/syruvia-replay-helper.zip && zip -0 -X -r ../public/app/syruvia-replay-helper.zip replay-in-incognito
