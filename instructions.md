# Start9 Bitcoin UI

## Documentation

- [How Start9 Bitcoin UI works](https://github.com/Start9Labs/start9-bitcoin-ui/blob/master/ARCHITECTURE.md) — what it reads from your node, and the API behind the page.

## What you get on StartOS

- **Web Interface**: a live dashboard of your Bitcoin node, and a 3D scene of the network your node knows and the chain it holds. Both update by themselves while the page is open.
- **A password** that keeps the page to yourself, unless you make it public. There is no username.

Everything on the page comes from your own node. Start9 Bitcoin UI only reads it: it cannot change the node's settings, spend from its wallets or send anything through it.

## Getting set up

1. Install and start **Bitcoin** if you haven't already. It does not need to finish syncing.
2. Run the **Set Password** action. Save the password it shows you, in a password manager for example: it cannot be shown again.
3. Start the service and wait for **Bitcoin Connection** to report that it is connected.
4. Open the **Web Interface** and enter the password.

## Using Start9 Bitcoin UI

While Bitcoin is still starting up, **Bitcoin Connection** shows what it is waiting for, and the page fills in once Bitcoin is ready.

The first time it connects, Start9 Bitcoin UI reads the history of the chain from your node, so the scene's chain fills in gradually. The page shows how far it has got.

### Being told when a transaction is mined

1. Search for a transaction that is still waiting, or open a link to it.
2. Press **Notify me when mined**. The page plays the sound once, so you know what to listen for.
3. Keep the browser tab open. When the transaction is mined, the sound plays and the tab's title starts with "Mined".

The **Watching** panel lists the transactions you chose and shows which have been mined. Remove one with the **×** beside it. The list is kept in your browser, so another browser or device has its own. If you close the page, nothing plays, but the panel shows what was mined the next time you open it.

Browsers can block sound until you click on a page. The panel says so when that happens; click anywhere to turn the sound on.

This needs Bitcoin's transaction index, fully built. Without it, the button is disabled and the page says why.

### Opening transactions from your wallet

A wallet that lets you choose a block explorer, such as Sparrow, can open its transactions here: enter the address of the **Web Interface** as the block explorer. Links to `/tx/<transaction id>` and `/address/<address>` work from anywhere else too. Opening an address needs address lookup, described below.

### Looking up Bitcoin addresses

The search box can also show the balance and history of any Bitcoin address. A Bitcoin node cannot answer that by itself, so this needs **Fulcrum** on the same server. It is off until you turn it on.

1. Run the **Enable Address Lookup** action. A new install suggests it; dismiss the suggestion if you don't want it.
2. If Fulcrum is not installed, install it and start it. It needs a Bitcoin node that keeps the whole chain, and will ask you to change Bitcoin's settings if yours does not.
3. Wait for its **Sync Progress** to finish. The first time can take many hours; the rest of Start9 Bitcoin UI works meanwhile.
4. Type or paste an address into the search box.

An address with more history than Fulcrum will return cannot be looked up, and the search says so.

The addresses you look up go only to your own Fulcrum. To stop using it, run **Disable Address Lookup**.

### Making it public

You can show the page to other people without giving them a password.

1. Run the **Enable Public Access** action.
2. Give the **Web Interface** an address your visitors can reach, such as a public domain. Enabling public access does not add or change the interface's addresses.

Anyone who can reach the page, including other services on this server, sees what you see. That includes your node's version, the addresses it advertises (which can include your home IP address), and its peers and their addresses. If address lookup is on, visitors can use it too. Visitors sharing an address share a lookup limit. Nobody can change anything.

To ask for the password again, run **Disable Public Access**. If you never set one, you will be asked to.

### If you lose the password

Run **Set Password** again. It replaces the password with a new random one, and everyone who is signed in has to enter the new one. Do the same if someone has the password who shouldn't.
