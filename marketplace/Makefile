# The Dormer catalog for Cozystack. See README.md.
COZYPKG ?= cozypkg

.PHONY: check validate gen

check:            ## the catalog's own checks, mistakes included
	python3 tools/check.py
	shellcheck tools/*.sh tests/*.sh

validate:         ## Cozystack's validator
	$(COZYPKG) validate repos/dormer

gen:              ## the catalog entry from the chart
	python3 tools/gen-appdefs.py repos/dormer/packages/system/dormer-rd
