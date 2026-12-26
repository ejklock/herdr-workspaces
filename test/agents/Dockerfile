# The agents image of the chat's Docker harness: Ubuntu 24.04 with Xvfb, Herdr 0.1.21 and herdr-core 0.1.23, Claude
# Code, Pi and OpenCode, plus the fake model server the agents answer to offline, and at-spi2-core with python3-dbus for
# the accessibility check that finds and presses the chat's toggle by name, ripgrep for the
# editor's search, and rsync and nc for a window opened from another. apt reads a dated Ubuntu snapshot;
# Node, herdr-core and the app are pinned by version and checked by sha256; the agents and the fake server are pinned
# by version while their own npm dependencies float. The build stops when an installed version is not the pinned one.
# Build: docker build -t herdr-chat-s0b test/agents
FROM ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18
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
    curl tar xz-utils xvfb xdotool xclip x11-apps imagemagick procps \
    libvulkan1 mesa-vulkan-drivers libxkbcommon0 libxkbcommon-x11-0 libxcb1 \
    libxcb-xkb1 libx11-6 libx11-xcb1 libwayland-client0 fonts-dejavu-core fonts-noto-core \
    dbus-x11 at-spi2-core python3 python3-dbus git \
  && rm -rf /var/lib/apt/lists/*

# Node 22: Pi and mock-llm-server need Node 20 or later.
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

# The Herdr desktop app.
ARG HERDR_APP_VERSION=0.1.21
ARG HERDR_APP_SHA256=bcd5055b2309268cdd9e7fa4b6ddfa3e3abc5c6ffb133dcbe61cea44a4a51d35
RUN curl -fsSL "https://releases.herdr.dev/app/${HERDR_APP_VERSION}/herdr-app-linux-x86_64.tar.gz" -o /tmp/app.tar.gz \
 && echo "${HERDR_APP_SHA256}  /tmp/app.tar.gz" | sha256sum -c - \
 && mkdir -p "/opt/herdr-${HERDR_APP_VERSION}" \
 && tar -xzf /tmp/app.tar.gz -C "/opt/herdr-${HERDR_APP_VERSION}" --strip-components=1 \
 && ln -s "/opt/herdr-${HERDR_APP_VERSION}/herdr-app" "/usr/local/bin/herdr-app-${HERDR_APP_VERSION}" \
 && rm /tmp/app.tar.gz

# The agents, at exact versions.
RUN npm i -g @anthropic-ai/claude-code@2.1.351 @mariozechner/pi-coding-agent@0.73.1 opencode-ai@1.19.6 \
 && test "$(claude --version)" = "2.1.351 (Claude Code)" \
 && test "$(pi --version 2>&1)" = "0.73.1" \
 && test "$(opencode --version)" = "1.19.6"

# The fake model server, at an exact version, and the script that gives it each agent's canned replies.
RUN mkdir -p /opt/fake-server \
 && npm i --prefix /opt/fake-server --save-exact mock-llm-server@0.2.2 \
 && test "$(node -p 'require("/opt/fake-server/node_modules/mock-llm-server/package.json").version')" = "0.2.2"

# ripgrep, which the editor's Search view runs (`rg --json`) in the folder it searches; without it the view says rg is not
# installed. It is a layer of its own so a change here does not rebuild the agents above. apt reads the same dated snapshot.
RUN apt-get update && apt-get install -y --no-install-recommends ripgrep \
 && rm -rf /var/lib/apt/lists/* \
 && rg --version > /dev/null

# The programs macOS has and a window opened from another needs: rsync copies the mods into its home, and nc asks its socket
# whether it runs.
RUN apt-get update && apt-get install -y --no-install-recommends rsync netcat-openbsd \
 && rm -rf /var/lib/apt/lists/* \
 && test -x /usr/bin/rsync && test -x /usr/bin/nc
COPY serve.mjs /opt/fake-server/serve.mjs
