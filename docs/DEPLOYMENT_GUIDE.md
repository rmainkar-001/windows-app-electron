# Installing and releasing

## Get a new version

1. Push to `main`. GitHub tests it and publishes a staging version.
2. The installed staging app finds it by itself, or at once with **Settings > Updates > Check for updates**.
3. A stable version is made with a tag such as `v1.0.0`. Keys, channels, signing and costs are in [RELEASING.md](RELEASING.md).

CI and the release are separate. **A release can appear even when CI is red, so look at CI first.**

## First installation in a shop

1. Install on the main PC. Choose **Start my business** and the type of business.
2. **Products > Save example file**. Fill it in with Excel, keep the CSV format, and import it. Set the barcode column to **Number, 0 decimals**, or Excel damages long barcodes.
3. **Settings > Printers:** choose the bill printer and print one test bill.
4. **Settings > Backup:** choose a folder on another drive.
5. **Staff > People:** add cashiers with their own PIN.

## Several counters

Update the main PC and **all** counters to the same version. Different versions do not bill together, to protect the data.

## Go back

A new version that cannot start is replaced by the old one automatically. To return to older data, use **Settings > Backup > Restore**. The present data is kept aside first.
