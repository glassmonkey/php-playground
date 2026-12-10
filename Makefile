# parameters
PHP_VERSION := 8.2

PHP_IMAGE := php-wasm:$(PHP_VERSION)

DIST_DIR := $(PWD)/dist
PHP_VERSIONS := 5.6 7.0 7.1 7.2 7.3 7.4 8.0 8.1 8.2 8.3 8.4 8.5 8.6

# PHP_VERSIONS is ascending, so its last entry is the maximum.
# Keep PHPantom on its latest reviewed artifact until PHP 8.6 is reviewed.
PHPANTOM_TARGET_VERSION ?= 8.5
PHPANTOM_BUILD_DIR ?= $(PWD)/build/phpantom-runtime
PHPANTOM_ASSET_DIR ?= $(PWD)/assets/lsp/phpantom

.PHONY: build-phpantom-runtime install-phpantom-runtime test-phpantom-runtime-native
build-phpantom-runtime:
	PHPANTOM_BUILD_OUTPUT_DIR="$(PHPANTOM_BUILD_DIR)" ./src/lsp/wasm/build-wasm.sh artifact $(PHPANTOM_TARGET_VERSION)

# Explicit asset adoption; a failed build never reaches these copies.
install-phpantom-runtime: build-phpantom-runtime
	cd src/lsp/wasm/third-party && shasum -a 256 -c SHA256SUMS
	mkdir -p "$(PHPANTOM_ASSET_DIR)"
	cp "$(PHPANTOM_BUILD_DIR)/$(PHPANTOM_TARGET_VERSION)/php-$(PHPANTOM_TARGET_VERSION).wasm" "$(PHPANTOM_ASSET_DIR)/php-$(PHPANTOM_TARGET_VERSION).wasm"
	cp "$(PHPANTOM_BUILD_DIR)/$(PHPANTOM_TARGET_VERSION)/php-$(PHPANTOM_TARGET_VERSION).provenance.json" "$(PHPANTOM_ASSET_DIR)/php-$(PHPANTOM_TARGET_VERSION).provenance.json"
	mkdir -p "$(PHPANTOM_ASSET_DIR)/third-party"
	cp -R src/lsp/wasm/third-party/. "$(PHPANTOM_ASSET_DIR)/third-party/"
	@echo "Installed PHPantom PHP $(PHPANTOM_TARGET_VERSION): $(PHPANTOM_ASSET_DIR)/php-$(PHPANTOM_TARGET_VERSION).wasm"

test-phpantom-runtime-native:
	./src/lsp/wasm/build-wasm.sh native-test

.PHONY: build-image build-wasm build build-all $(addprefix build-,$(PHP_VERSIONS))

build-image:
	cd src/wasm && \
	docker build . --tag=$(PHP_IMAGE) \
		--build-arg PHP_VERSION=$(PHP_VERSION) && \
	cd -

CMD_DIST := cp /root/output/php* /output

build-wasm: build-image
	docker run --rm -v $(DIST_DIR):/output $(PHP_IMAGE) \
		sh -c '$(CMD_DIST)';
	mv $(DIST_DIR)/php-$(PHP_VERSION).js src/wasm-assets/;
	./node_modules/.bin/prettier --write src/wasm-assets/php-$(PHP_VERSION).js
	mv $(DIST_DIR)/php-$(PHP_VERSION).wasm assets/;

ifeq ($(shell uname), Darwin)
JOBS := $(shell sysctl -n hw.ncpu)
else
JOBS := $(shell grep -c ^processor /proc/cpuinfo)
endif

build:
	$(MAKE) build-all -j$(JOBS)

# too heavy
build-all: $(addprefix build-,$(PHP_VERSIONS))

define build-version-target
build-$(1):
	$$(MAKE) build-wasm PHP_VERSION=$(1)
endef
$(foreach version,$(PHP_VERSIONS),$(eval $(call build-version-target,$(version))))

public/index.js:
	npm run build

debug: build-image
	docker run -it --rm -v $(DIST_DIR):/output $(PHP_IMAGE) bash

.PHONY: lint
lint:
	npm run lint:js
	npm run build:types

.PHONY: test
test:
	npm run test

.PHONY: test-cl
test-ci:
	npm run test:ci

.PHONY: style-fix
style-fix:
	npm run lint:js:fix
	npm run format

.PHONY: clean-image
clean-image:
	docker image rm `docker images php-wasm -q`
