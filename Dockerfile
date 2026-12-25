FROM rust:1-alpine AS ppf-engine
RUN apk add --no-cache musl-dev
WORKDIR /src/PPF
COPY PPF/engine/rust-toolchain.toml engine/
RUN cd engine && rustup toolchain install
COPY PPF/engine engine
# sharing=locked: other builds share this cache (Dockerfile and Dockerfile.prod),
# and cargo's download lock lives outside the cache folder.
RUN --mount=type=cache,id=ppf-engine-registry,sharing=locked,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/PPF/engine/target \
    RUSTFLAGS="-C target-feature=-crt-static" sh engine/build_native.sh

FROM rust:1-alpine AS jcs-engine
RUN apk add --no-cache musl-dev
WORKDIR /src/JCS
COPY JCS/engine/rust-toolchain.toml engine/
RUN cd engine && rustup toolchain install
COPY JCS/engine engine
RUN --mount=type=cache,id=jcs-engine-registry,sharing=locked,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/JCS/engine/target \
    RUSTFLAGS="-C target-feature=-crt-static" sh engine/build_native.sh

FROM rust:1-alpine AS tgt-engine
RUN apk add --no-cache musl-dev
WORKDIR /src/TGT
COPY TGT/engine/rust-toolchain.toml engine/
RUN cd engine && rustup toolchain install
COPY TGT/engine engine
RUN --mount=type=cache,id=tgt-engine-registry,sharing=locked,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/TGT/engine/target \
    RUSTFLAGS="-C target-feature=-crt-static" sh engine/build_native.sh

FROM python:3.13-alpine

RUN apk add --no-cache mariadb-connector-c-dev libgcc
RUN apk add --no-cache --virtual build-deps gcc musl-dev pkgconf mariadb-dev
# node runs the browser rules for the native/Wasm parity test (tests.test_lbr_parity)
RUN apk add --no-cache nodejs

RUN apk add --no-cache mysql-client 

# Set environment variables
COPY --from=ppf-engine /src/PPF/ppf_engine.so /opt/ppf/ppf_engine.so
COPY --from=jcs-engine /src/JCS/jcs_engine.so /opt/jcs/jcs_engine.so
COPY --from=tgt-engine /src/TGT/tgt_engine.so /opt/tgt/tgt_engine.so
# Outside /app: docker-compose.yml bind-mounts the checkout over /app.
ENV PYTHONPATH=/opt/ppf:/opt/jcs:/opt/tgt
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# Set the working directory
WORKDIR /app

# Install dependencies
COPY requirements.txt /app/
RUN pip install -r requirements.txt
# DEBUG=True imports these; requirements-dev also has rulebook tooling
# (onnxruntime, pymupdf) that has no musl wheels on Alpine.
RUN pip install django-debug-toolbar django-debug-toolbar-template-profiler pyinstrument

# No COPY of the code: docker-compose.yml bind-mounts the checkout over /app.
CMD ./start.sh
