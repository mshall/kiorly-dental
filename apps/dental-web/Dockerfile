# kiorly-dental staff web production image (static staff web). Build from the repository root:
#   docker build -f apps/dental-web/Dockerfile -t kiorly-dental-web .
# The shared Kiorly design system (kiorly-ui.css, theme.js, passport-pkce.js, fonts/) comes from the pinned @kiorly/vertical-framework package, not a copy.
# Non-root nginx (uid 101) on port 8080. Serves apps/dental-web/public at /app/ with the CSP the API's own static handler sends, and proxies every other path
# to $API_UPSTREAM (default dental-api:4700) so the UI and API share one origin. Probe: GET /web-healthz (the API's /healthz and /readyz pass through).
FROM node:26-bookworm-slim AS shared
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/dental-domain/package.json packages/dental-domain/
COPY apps/dental-api/package.json apps/dental-api/
COPY tools/ts-api/package.json tools/ts-api/
COPY vendor ./vendor
RUN npm ci --omit=dev --ignore-scripts
# The four-language contract (@kiorly/contracts/i18n, French and Spanish rollout): only i18n.js and the chunks it imports, served at /app/kiorly-i18n/ like the API does.
RUN node -e 'const fs=require("fs"),d="node_modules/@kiorly/contracts/dist/",seen=new Set(["i18n.js"]),q=["i18n.js"];while(q.length){const f=q.pop();for(const m of fs.readFileSync(d+f,"utf8").matchAll(/chunk-[A-Z0-9]+\.js/g))if(!seen.has(m[0])){seen.add(m[0]);q.push(m[0])}}fs.mkdirSync("/i18n");for(const f of seen)fs.copyFileSync(d+f,"/i18n/"+f)'

# The shared Document Capture SDK (@kiorly/document-capture, vendored): the ESM build only (no react entry, no types), served at /app/kiorly-document-capture/ like the API does.
RUN mkdir /capture && cp -R node_modules/@kiorly/document-capture/dist/esm/. /capture/ && rm -rf /capture/react

FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY ops/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY apps/dental-web/public /usr/share/nginx/html/app
# "My Website" menu entry (provider website workspace): the address is a deployment value written into the page; empty keeps the entry hidden.
ARG MY_WEBSITE_URL=""
# Document Capture SDK kill switch for the records upload picker: "on" (default) uses the SDK chooser, "off" restores the previous plain file input.
ARG DOCUMENT_CAPTURE_SDK="on"
USER 0
RUN sed -i "s#name=\"kiorly-my-website\" content=\"\"#name=\"kiorly-my-website\" content=\"${MY_WEBSITE_URL}\"#" /usr/share/nginx/html/app/index.html \
 && sed -i "s#name=\"kiorly-document-capture\" content=\"on\"#name=\"kiorly-document-capture\" content=\"${DOCUMENT_CAPTURE_SDK}\"#" /usr/share/nginx/html/app/index.html
USER 101
COPY --from=shared /repo/node_modules/@kiorly/vertical-framework/web /usr/share/nginx/html/app
COPY --from=shared /i18n /usr/share/nginx/html/app/kiorly-i18n
COPY --from=shared /capture /usr/share/nginx/html/app/kiorly-document-capture
ENV API_UPSTREAM=dental-api:4700
ENV WEB_CSP="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
# Only the two variables above are substituted; nginx's own $uri, $host and similar are left alone.
ENV NGINX_ENVSUBST_FILTER="^(API_UPSTREAM|WEB_CSP)$"
EXPOSE 8080
USER 101
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/web-healthz"]
