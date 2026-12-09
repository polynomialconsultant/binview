# Hosting on GitHub Pages

BinView is a static page, so GitHub Pages can serve it directly from this repository.

## Turn it on

1. Repository **Settings → Pages**.
2. **Source:** *Deploy from a branch*, **Branch:** `main`, folder **/ (root)**, then **Save**.
3. After a minute, the app is at `https://<user>.github.io/<repository>/`, for example
   `https://polynomialconsultant.github.io/binview/`.

The live app: **https://polynomialconsultant.github.io/binview/**. `index.html` at the root is the app. `.nojekyll` tells Pages to serve the files as they are.

## Public or private

- On a **free** GitHub account, Pages only serves **public** repositories, so anyone with the link can use the tool and read the code.
- **GitHub Pro, Team or Enterprise** can serve Pages from a private repository. **Enterprise Cloud** can also limit the site to
  members of your organization.
- Without Pages, keep the repository private and share `dist/binview.html`. It works the same when opened from disk.

## Privacy

Serving the page from GitHub doesn't change where your data goes. The page has no network code: result files,
templates and logos are read by the browser on your computer and never uploaded. GitHub only serves the HTML file.
Settings, the project title and logos are stored in the browser's local storage, per computer and per site address.

## Updating

1. Change files in `web/`.
2. Run `python web/build.py`.
3. Commit `index.html` and `dist/binview.html` with your changes and push.

Pages republishes automatically, and CI checks that the build is current.

## Using it inside a company

Before publishing, check your employer's policy on putting tools developed for work on a public or personal GitHub
account. Keep real models, results, customer names and logos out of the repository; the tests use only the public sample model
and synthetic data.
