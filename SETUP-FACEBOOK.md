# Awtomatikong Facebook Posts sa Website (GitHub Pages)

## Paano ito gumagana

```
Facebook Page ──► GitHub Action (bawat 3 oras) ──► data/facebook-posts.json + mga larawan
                                                         │
                                         website mo (js/facebook-feed.js) ──► ipinapakita bilang cards
```

Ang GitHub Pages ay *static* lang (walang server), at hindi ligtas ilagay ang Facebook token sa website
code dahil makikita ito ng lahat. Kaya ang **GitHub Action** ang kumukuha ng posts at nagse-save ng
resulta sa repo mo. Ang website ay binabasa lang ang naka-save na file.

## Mga file na idinagdag / binago

```
index.html                          ← BINAGO (may bagong #facebook section, nav link, CSS at JS link)
css/facebook-feed.css               ← BAGO (disenyo ng feed)
js/facebook-feed.js                 ← BAGO (nagpapakita ng posts)
data/facebook-posts.json            ← BAGO (SAMPLE muna; mapapalitan ng totoong posts)
scripts/fetch-facebook.mjs          ← BAGO (kumukuha ng posts sa Facebook)
.github/workflows/update-facebook.yml ← BAGO (awtomatikong tumatakbo kada 3 oras)
```
Hindi ginalaw ang `css/styles.css` mo.

## Hakbang 1: I-upload sa GitHub
Kopyahin ang lahat ng file sa itaas sa repo mo (sundin ang folder structure) at i-commit.
Siguraduhing naka-on ang **Settings → Pages** para sa repo.

Agad na makikita ang feed gamit ang SAMPLE data, para makita mo ang itsura.

## Hakbang 2: Kunin ang Page ID at Page Access Token

Kailangan mong **admin ng Facebook Page**.

1. Pumunta sa <https://developers.facebook.com> → **My Apps → Create App**
   (piliin ang "Other" / "Business"). Hindi na kailangang i-publish ang app; puwede itong naka-**Development mode**.
2. Buksan ang **Graph API Explorer** (Tools → Graph API Explorer).
   - Piliin ang app mo, **User or Page → Get User Access Token**.
   - Idagdag ang permissions: `pages_show_list` at `pages_read_engagement`.
   - Generate Access Token at piliin ang Page mo kapag tinanong.
3. Gawing **long-lived** ang token. Buksan sa browser (palitan ang mga CAPITAL):
   ```
   https://graph.facebook.com/v23.0/oauth/access_token?grant_type=fb_exchange_token&client_id=APP_ID&client_secret=APP_SECRET&fb_exchange_token=SHORT_TOKEN
   ```
   (Ang `APP_ID` at `APP_SECRET` ay nasa **App settings → Basic**.)
4. Gamitin ang long-lived token para kunin ang **Page token**:
   ```
   https://graph.facebook.com/v23.0/me/accounts?access_token=LONG_LIVED_USER_TOKEN
   ```
   Sa resulta, hanapin ang Page mo. Kopyahin ang `id` (**Page ID**) at `access_token` (**Page Access Token**).
   Ang Page token na galing sa long-lived user token ay karaniwang **hindi nag-e-expire**.
5. Opsyonal na pag-check: ilagay ang Page token sa **Access Token Debugger**
   (<https://developers.facebook.com/tools/debug/accesstoken>) at tingnan kung "Expires: Never".

## Hakbang 3: Ilagay sa GitHub Secrets
Sa repo: **Settings → Secrets and variables → Actions → New repository secret**

| Name | Value |
|---|---|
| `FB_PAGE_ID` | ang Page ID |
| `FB_PAGE_TOKEN` | ang Page Access Token |

> **Huwag** ilagay ang token (o App Secret) sa `index.html`, JS file, o kahit saan sa repo. Sa Secrets lang.

## Hakbang 4: Subukan
**Actions tab → "Update Facebook posts" → Run workflow.**
Kapag berde (✓), papalitan na ng totoong posts mo ang sample sa `data/facebook-posts.json`
at magre-refresh ang website pagkalipas ng ilang minuto.

Pagkatapos nito, kusa na itong tatakbo kada 3 oras. Para baguhin, i-edit ang `cron` sa
`.github/workflows/update-facebook.yml`.

## Mga setting na puwede mong baguhin (sa `index.html`, sa `<section id="facebook">`)
- `data-fb-limit="9"` ← ilang posts ang ipapakita
- `data-fb-card-name="FCCWA"` ← maikling pangalan sa bawat card (alisin para gamitin ang buong pangalan ng Page)
- `data-fb-page-url="https://www.facebook.com/"` ← **palitan ng link ng Page mo** (backup lang ito kung walang link sa data)

## Kung may problema
- **Walang lumalabas na bagong post** → tingnan ang Actions tab. Pula (✗)? Buksan ang log; nakasulat doon ang dahilan.
- **"token is invalid or expired"** → gumawa ng bagong Page Access Token (Hakbang 2) at i-update ang `FB_PAGE_TOKEN` secret.
- **"Missing permission"** → kulang ang `pages_read_engagement`; ulitin ang Hakbang 2.
- **Blangko kapag binuksan ang index.html sa computer (double-click)** → normal ito; hindi pinapayagan ng browser ang pag-load ng JSON sa `file://`. Gumamit ng local server (hal. VS Code "Live Server") o tingnan na lang sa GitHub Pages.
- **Hindi tumatakbo ang schedule** → kung walang aktibidad sa repo nang matagal, maaaring i-pause ng GitHub ang scheduled workflows. Pumunta sa Actions at i-enable ulit, o pindutin ang "Run workflow".
- Ang mga video ay ipinapakita bilang thumbnail na may play button; kapag pinindot, bubukas ang video sa Facebook.
- Ang Facebook ay nagbabago paminsan-minsan ng API rules at versions. Kung may error tungkol sa version, magdagdag ng `FB_API_VERSION` (hal. `v24.0`) sa `env` ng workflow.

## Alternatibo (walang token)
Ang opisyal na **Facebook Page Plugin** (iframe) ay hindi nangangailangan ng token, pero hindi mo
makokontrol ang disenyo, kaya hindi ito magiging kapareho ng sample mo.
