FROM rust:1-bookworm AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY migrations ./migrations
COPY web ./web
RUN cargo build --locked --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 paperduck \
    && useradd --uid 10001 --gid 10001 --no-create-home paperduck \
    && mkdir -p /app/data && chown 10001:10001 /app/data
WORKDIR /app
COPY --from=builder /build/target/release/paperduck /usr/local/bin/paperduck
USER 10001:10001
ENV PAPERDUCK_BIND=0.0.0.0:3000 \
    DATABASE_URL=sqlite://data/paperduck.sqlite?mode=rwc \
    PAPERDUCK_TIMEZONE=Asia/Shanghai \
    PAPERDUCK_FONT=/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
EXPOSE 3000
VOLUME ["/app/data"]
ENTRYPOINT ["paperduck"]
