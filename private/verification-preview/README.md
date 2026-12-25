# Private Management Resources

These fictional management-review resources are deliberately outside `public/`.
Only the authenticated preview resource API serves them, with a current preview
grant, strict filename allowlist, integrity hashes and private/no-store/noindex
headers. Never move them to public storage or add credential-bearing URLs.

`gallery.zip` is the unchanged approved Desktop gallery:74PNG screenshots,
original index.html, manifest.json and fictional PIN email HTML. The PDF is the
eight-page branded management guide. `resources.json` records SHA256 checksums
and the exact ZIP allowlist. The gallery's sandbox never permits scripts.

Rebuild the guide only when authorised using
`scripts/build-verification-management-guide.py`. Preserve original screenshots,
render/inspect every PDF page and rerun resource/access/browser regression checks.
