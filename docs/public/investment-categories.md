# Investment Categories

Renly supports 10 investment categories. Each one represents a different type of financial holding you might have. Some categories support automatic pricing (the app fetches current prices for you), while others require manual entry.

---

## Categories at a glance

| Category           | Auto-priced | Price source        | Typical currency |
| ------------------ | ----------- | ------------------- | ---------------- |
| Stocks             | Yes         | Yahoo Finance       | USD              |
| CEDEARs            | Yes         | Yahoo Finance (.BA) | ARS              |
| Crypto             | Yes         | CoinGecko           | USD              |
| Government Bonds   | Yes         | data912 (.BA)       | ARS or USD       |
| Corporate Bonds    | No          | Manual              | ARS or USD       |
| FCI (Mutual Funds) | Yes         | CAFCI               | ARS or USD       |
| Dollars            | No          | Manual              | USD              |
| Real Estate        | No          | Manual              | USD              |
| Term Deposit       | No          | Manual              | ARS              |
| Other              | No          | Manual              | Any              |

---

## Stocks

US-listed stocks traded on American exchanges (NYSE, NASDAQ). Examples: AAPL (Apple), MSFT (Microsoft), GOOGL (Alphabet), AMZN (Amazon).

When you add a stock and provide its ticker symbol, Renly fetches prices automatically from Yahoo Finance. You'll see updated values without entering them yourself.

**Ticker:** Yes (e.g., `AAPL`)
**Price history:** Yes -- daily historical prices are available.

## CEDEARs

CEDEARs (Certificados de Deposito Argentinos) are certificates traded on BYMA (the Argentine stock exchange) that represent shares of foreign companies. They let you invest in Apple, Google, or Tesla without needing a US brokerage account.

Renly fetches CEDEAR prices from Yahoo Finance using the `.BA` suffix (e.g., `AAPL.BA` for Apple's CEDEAR).

**Ticker:** Yes (e.g., `AAPL.BA`)
**Price history:** Yes -- daily historical prices are available.

### CEDEAR ratios

Each CEDEAR has a conversion ratio to the underlying stock. For example, if the ratio for AAPL.BA is 10:1, it means you need 10 CEDEARs to equal one share of Apple stock. These ratios matter for understanding the real value of your position.

Renly fetches CEDEAR ratios monthly from Banco Comafi, the principal issuing entity for stock CEDEARs in Argentina (authorized by CNV, 90%+ of programs). Ratios can change when the underlying stock splits.

## Crypto

Cryptocurrencies like Bitcoin (BTC), Ethereum (ETH), Solana (SOL), etc. Prices are fetched from CoinGecko, with Coinbase as a backup if CoinGecko is unavailable.

**Ticker:** Yes. Either the symbol (`BTC`, `ETH`) or the full CoinGecko coin id (`bitcoin`, `ethereum`) works -- Renly translates between them for you.
**Price history:** Only the latest price is fetched day to day. Historical values come from your monthly snapshots, though a past date can still be looked up when you enter one.

## Government Bonds

Argentine sovereign bonds traded on BYMA, such as AL30 (Bonar 2030) and GD30 (Global 2030). These are denominated in ARS or USD depending on the series.

Renly fetches bond prices from data912, an Argentine market data source, using the `.BA` suffix. The plain ticker is the peso price (`AL30.BA`); the one ending in D or C is the dollar price (`AL30D.BA`, `AL30C.BA`). The exchange quotes bonds per 100 of face value; Renly shows the price of one, so enter your quantity as the face value you hold (your _nominales_).

**Ticker:** Yes (e.g., `AL30.BA`, `GD30.BA`)
**Price history:** Daily prices since 2021 for the Globales (GD29 to GD46) and the Bonares AL29, AL30, AL35, AE38 and AL41, and for some others. Many bonds and bills, the Bonares AN29, AO27 and AO28 among them, only have today's price, so a past one has to be entered by hand.

## Corporate Bonds

Corporate bonds (Obligaciones Negociables, or ONs) issued by Argentine companies. Examples: YPF, Pampa Energia, Telecom Argentina.

These are currently manual-entry only. Reliable, automated price feeds for Argentine corporate bonds are not yet available through free APIs.

**Ticker:** No
**Price history:** No -- you enter values yourself each month.

## FCI (Mutual Funds)

Fondos Comunes de Inversion, Argentine mutual funds. Each fund class has a unique CAFCI code (the industry registry number). Renly fetches cuotaparte (unit price) values daily from the CAFCI public data feed.

To set up an FCI investment, enter the CAFCI code as the ticker (e.g., 2409 for "Bull Market Acciones Argentinas - Clase B"). The app will automatically fetch the latest cuotaparte value and use it for snapshots.

**Ticker:** Yes (CAFCI code, e.g., 2409)
**Price source:** CAFCI public Excel (`api.pub.cafci.org.ar`), with ArgentinaDatos JSON API as fallback.
**Price history:** No -- manual entry required.

## Dollars

Physical or digital dollar positions. This is for tracking money held in US dollars -- in a bank account, under the mattress, or in a broker's money market account.

**Ticker:** No
**Price history:** No -- you enter the amount yourself.

## Real Estate

Real estate investments: properties, land, or REITs (if not publicly traded). You track these by entering their estimated value periodically.

**Ticker:** No
**Price history:** No -- you enter the estimated value yourself.

## Term Deposit

Fixed-term deposits (plazos fijos) at banks. These have a known value at maturity, and you update them monthly as interest accrues or as you renew.

**Ticker:** No
**Price history:** No -- you enter the current value yourself.

## Other

Anything that doesn't fit the categories above: collectibles, private equity, loans to friends, art, etc.

**Ticker:** No
**Price history:** No -- you enter the value yourself.

---

## How automatic pricing works

For investments with a ticker (stocks, CEDEARs, crypto, government bonds, FCIs), Renly:

1. **Fetches prices daily** from the relevant market data provider (Yahoo Finance, data912, CoinGecko or CAFCI). Every category except government bonds also has a backup source, used only when the main one cannot be reached, so a single provider having a bad day does not leave your portfolio on yesterday's prices.
2. **Generates automatic snapshots** at the end of each month. If you hold 50 shares of AAPL and the price on January 31st is $182.50, the app creates a snapshot with a value of $9,125.00 automatically.
3. **Lets you look up prices** when entering past data, where the provider keeps a history (stocks and CEDEARs through Yahoo Finance, crypto, and some government bonds); an FCI's value is published for the current day only, so a past one has to be entered by hand. If you're entering a snapshot for November 2025, the app can fetch the price from that date so you don't have to look it up yourself.

## What "manual entry" means

For investments without automatic pricing (corporate bonds, dollars, real estate, term deposits, other), you enter the value yourself. Typically this means:

- Once a month, you go to the data entry screen.
- You see all your investments listed with their previous values as placeholders.
- You type in the current value for anything that changed.
- Hit save. That's it.

The goal is to make this fast -- you should only need to update numbers that actually changed.
