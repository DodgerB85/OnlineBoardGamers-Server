FROM rust:1-alpine AS ppf-engine
RUN apk add --no-cache musl-dev
WORKDIR /src/PPF
COPY PPF/engine engine
RUN RUSTFLAGS="-C target-feature=-crt-static" sh engine/build_native.sh

FROM rust:1-alpine AS jcs-engine
RUN apk add --no-cache musl-dev
WORKDIR /src/JCS
COPY JCS/engine engine
RUN RUSTFLAGS="-C target-feature=-crt-static" sh engine/build_native.sh

FROM python:3.13-alpine

RUN apk add --no-cache mariadb-connector-c-dev libgcc
RUN apk add --no-cache --virtual build-deps gcc musl-dev pkgconf mariadb-dev
# node runs the browser rules for the native/Wasm parity test (tests.test_lbr_parity)
RUN apk add --no-cache nodejs

RUN apk add --no-cache mysql-client 

# Set environment variables
COPY --from=ppf-engine /src/PPF/ppf_engine.so /opt/ppf/ppf_engine.so
COPY --from=jcs-engine /src/JCS/jcs_engine.so /opt/jcs/jcs_engine.so
ENV PYTHONPATH=/opt/ppf:/opt/jcs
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

# Copy the project code into the container
COPY . /app/

CMD ./start.sh
