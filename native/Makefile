CXX ?= g++
NODE_INCLUDE ?= /usr/include/node
CXXFLAGS := -std=c++20 -O3 -Wall -Wextra -Werror -fPIC -pthread -Iinclude
BUILD_DIR := build

CORE_LIB := $(BUILD_DIR)/liblookout_core.so
CORE_OBJ := $(BUILD_DIR)/lookout_core.o
NAPI_OBJ := $(BUILD_DIR)/napi_bridge.o
NAPI_ADDON := $(BUILD_DIR)/lookout_native.node

TEST_BIN := $(BUILD_DIR)/abi_layout_check

.PHONY: all clean test

all: $(CORE_LIB) $(NAPI_ADDON)

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)

$(CORE_OBJ): src/lookout_core.cpp include/lookout_c_api.h | $(BUILD_DIR)
	$(CXX) $(CXXFLAGS) -c src/lookout_core.cpp -o $(CORE_OBJ)

$(CORE_LIB): $(CORE_OBJ)
	$(CXX) -shared -pthread $(CORE_OBJ) -o $(CORE_LIB)

$(NAPI_OBJ): src/napi_bridge.cpp include/lookout_c_api.h | $(BUILD_DIR)
	$(CXX) $(CXXFLAGS) -DNODE_GYP_MODULE_NAME=lookout_native -I$(NODE_INCLUDE) -c src/napi_bridge.cpp -o $(NAPI_OBJ)

$(NAPI_ADDON): $(CORE_OBJ) $(NAPI_OBJ)
	$(CXX) -shared -pthread $(CORE_OBJ) $(NAPI_OBJ) -o $(NAPI_ADDON)

$(TEST_BIN): tests/abi_layout_check.cpp $(CORE_LIB)
	$(CXX) $(CXXFLAGS) tests/abi_layout_check.cpp $(CORE_LIB) -Wl,-rpath,'$$ORIGIN' -o $(TEST_BIN)

test: $(TEST_BIN)
	./$(TEST_BIN)

clean:
	rm -rf $(BUILD_DIR)
