# Static landing page. Non-root nginx listening on 8080.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html terms.html privacy.html legal.css /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
EXPOSE 8080
