# Bitcoin Observatory

## Documentation

- [How Bitcoin Observatory works](https://github.com/Start9Labs/bitcoin-observatory-startos/blob/master/app/ARCHITECTURE.md) — what it reads from your node, and the API behind the page.

## What you get on StartOS

- **Web Interface**: a live dashboard of your Bitcoin node, and a 3D scene of the network your node knows and the chain it holds. Both update by themselves while the page is open.
- **A password** that keeps the page to yourself. There is no username.

Everything on the page comes from your own node. Bitcoin Observatory only reads it: it cannot change the node's settings, spend from its wallets or send anything through it.

## Getting set up

1. Install and start **Bitcoin** if you haven't already. It does not need to finish syncing.
2. Run the **Set Password** action. Save the password it shows you, in a password manager for example: it cannot be shown again.
3. Start Bitcoin Observatory and wait for **Bitcoin Connection** to report that it is connected.
4. Open the **Web Interface** and enter the password.

## Using Bitcoin Observatory

While Bitcoin is still starting up, **Bitcoin Connection** shows what it is waiting for, and the page fills in once Bitcoin is ready.

The first time it connects, Bitcoin Observatory reads the history of the chain from your node, so the scene's chain fills in gradually.

### Looking up Bitcoin addresses

The search box can also show the balance and history of any Bitcoin address. A Bitcoin node cannot answer that by itself, so this needs an indexer, **Electrs** or **Fulcrum**, on the same server. It is off until you choose one.

1. Run the **Address Lookup** action and choose Electrs or Fulcrum. If you already have one of them, choose that one.
2. If it is not installed, install it and start it. It needs a Bitcoin node that keeps the whole chain, and will ask you to change Bitcoin's settings if yours does not.
3. Wait for its **Sync Progress** to finish. The first time can take many hours; the rest of Bitcoin Observatory works meanwhile.
4. Type or paste an address into the search box.

An address with a very long history takes Electrs many seconds, and Electrs answers nothing else meanwhile, including wallets connected to it. Fulcrum answers such an address in about a second. Either one refuses an address with more history than it will return, and the search says so.

The addresses you look up go only to your own indexer. To stop using it, run **Address Lookup** again and choose Off.

### If you lose the password

Run **Set Password** again. It replaces the password with a new random one, and everyone who is signed in has to enter the new one. Do the same if someone has the password who shouldn't.
