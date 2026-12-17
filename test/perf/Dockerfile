# The image of the conversation readers' measurement harness: Ubuntu 24.04 with Node, herdr-core, an SSH server and
# client, and tc for added network latency. One image runs both machines: the reading machine and the machine reached
# over SSH. apt reads a dated Ubuntu snapshot; Node and herdr-core are pinned by version and checked by sha256, the same
# pins as the agents harness (test/agents/Dockerfile). The build stops when an installed version is not the pinned one.
# Build: docker build -t herdr-perf test/perf
FROM ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18 AS machine
ENV DEBIAN_FRONTEND=noninteractive
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
# apt reads the Ubuntu archive as it was at one date (snapshot.ubuntu.com), so a rebuild installs the same packages.
# The snapshot service answers only over https and the base image has no CA certificates yet, so ca-certificates
# comes first without a TLS peer check on that host alone; apt still checks the archive's signed Release file and every
# package's hash against it. Every later fetch checks the peer.
ARG UBUNTU_SNAPSHOT=20261215T000000Z
RUN sed -i -E "s#http://(archive|security)\.ubuntu\.com/ubuntu/?#https://snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/#" \
      /etc/apt/sources.list.d/ubuntu.sources \
 && test "$(grep -c "^URIs: https://snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/$" /etc/apt/sources.list.d/ubuntu.sources)" = 2 \
 && apt-get -o Acquire::https::snapshot.ubuntu.com::Verify-Peer=false update \
 && apt-get -o Acquire::https::snapshot.ubuntu.com::Verify-Peer=false install -y --no-install-recommends ca-certificates \
 && apt-get update && apt-get install -y --no-install-recommends \
    curl xz-utils procps iproute2 openssh-server openssh-client \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd /root/.ssh \
 && chmod 700 /root/.ssh

ARG NODE_VERSION=22.11.0
ARG NODE_SHA256=83bf07dd343002a26211cf1fcd46a9d9534219aad42ee02847816940bf610a72
RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE \
 && rm /tmp/node.tar.xz \
 && test "$(node --version)" = "v${NODE_VERSION}"

# herdr-core from its release manifest (releases.herdr.dev/core/<version>/manifest.json), as Herdr's installer does.
ARG HC_VERSION=0.1.23
ARG HC_SHA256=c2779a183d8dae5183e08a3492b7fcb24e95d5da26386428365a884a9c02066d
RUN curl -fsSL "https://releases.herdr.dev/core/${HC_VERSION}/herdr-core-linux-x86_64.tar.gz" -o /tmp/hc.tar.gz \
 && echo "${HC_SHA256}  /tmp/hc.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/hc.tar.gz -C /usr/local/bin herdr-core \
 && ln -s herdr-core /usr/local/bin/hc \
 && rm /tmp/hc.tar.gz \
 && test "$(hc --version)" = "hc ${HC_VERSION}"

# The Rust helper (arms/rust-follow.mjs): built static for musl in a pinned Rust image, so the host's toolchain never
# reaches it. The crate is a named build context, since it lives outside the repository:
#   docker build --target helper-artifact --build-context helper-crate=<crate folder> -o <artifacts folder> test/perf
FROM rust:1.99.1-alpine@sha256:44819b27be4c97b0e4d7203bd2e02c4820f97700211b6a37fb4c246a2de59383 AS helper-build
WORKDIR /crate
COPY --from=helper-crate . .
ENV RUSTFLAGS="-C target-feature=+crt-static"
RUN cargo build --release --locked --target x86_64-unknown-linux-musl \
 && mkdir -p /out \
 && cp target/x86_64-unknown-linux-musl/release/reader-helper /out/reader-helper \
 && { echo "build: RUSTFLAGS='-C target-feature=+crt-static' cargo build --release --locked --target x86_64-unknown-linux-musl"; \
      echo "image: rust:1.99.1-alpine@sha256:44819b27be4c97b0e4d7203bd2e02c4820f97700211b6a37fb4c246a2de59383"; \
      cargo --version; rustc --version; \
      echo "crate: $(cat Cargo.toml Cargo.lock src/*.rs | sha256sum | cut -d' ' -f1)"; \
      echo "sha256: $(sha256sum /out/reader-helper | cut -d' ' -f1)"; \
      echo "size: $(wc -c < /out/reader-helper)"; } > /out/reader-helper.build.txt

FROM scratch AS helper-artifact
COPY --from=helper-build /out/ /

# The image of the measurement run: the machine itself.
FROM machine AS herdr-perf
