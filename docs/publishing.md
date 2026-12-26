# Publishing the app

The web app goes to [GitHub Pages](https://docs.github.com/en/pages) (decision D17). It consists of files only, so nothing has to run on a server.

Nothing has been published yet. The workflow [Publish](../.github/workflows/publish.yml) only starts by hand. It refuses while `brand.json` says `"isCodename": true`, and for every commit whose checks have not all passed.

## Before the first time

The address must be right from the first day. Saved labs belong to the address: under another one, the browser shows none of them. Shared links contain it as well. And [GitHub does not redirect](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository) the old address after a repository was renamed.

1. Put the final name into `brand.json`, with `"isCodename": false`.
2. Give the repository its final name, and correct `repository` in `brand.json`.
3. Decide on the address:

| Address | What it needs |
|---|---|
| `https://<name>.org` or similar | A domain, which costs money every year. It stays the same even if the app moves to another host |
| `https://<organization>.github.io` | A free GitHub organization with that name, and the repository in it, named `<organization>.github.io` |
| `https://<account>.github.io/<repository>` | Nothing. It contains the name of the account |

4. On GitHub: Settings, Pages, "Source": "GitHub Actions". With a domain of our own, enter it there too.
5. Complete the [release checklist](spec/13-delivery.md#release-checklist).

## Every time

On GitHub: Actions, "Publish", "Run workflow". It takes a few minutes. People with the app open keep the old version until they have closed all its tabs.

## Good to know

- Pages is free for public repositories. One account can have one site for itself, and one more for each repository.
- A site may have 1 GB, and about [100 GB of traffic](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) per month. All files of the app together have about 2 MB.
- GitHub [stores the IP addresses](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection) of visitors for security. The app itself sends nothing.
- All sites of one account share the storage of the browser. The app uses names of its own there, and [a test](../tests/browser/hosting.spec.ts) checks that neighbours do not disturb each other.
