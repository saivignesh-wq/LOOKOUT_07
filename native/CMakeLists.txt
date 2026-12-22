cmake_minimum_required(VERSION 3.20)
project(lookout_native VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

find_package(Threads REQUIRED)

option(LOOKOUT_BUILD_SHARED "Build lookout_core as a shared library (DLL/SO/DYLIB) for Rust FFI" ON)
option(LOOKOUT_BUILD_NODE_ADDON "Build Node-API (.node) addon when Node headers are supplied" OFF)
set(LOOKOUT_NODE_INCLUDE_DIR "" CACHE PATH "Path to Node.js include directory containing node_api.h")

if(LOOKOUT_BUILD_SHARED)
  add_library(lookout_core SHARED src/lookout_core.cpp)
  target_compile_definitions(lookout_core PRIVATE LOOKOUT_BUILDING_DLL)
else()
  add_library(lookout_core STATIC src/lookout_core.cpp)
  target_compile_definitions(lookout_core PUBLIC LOOKOUT_STATIC)
endif()

target_include_directories(lookout_core
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)
target_link_libraries(lookout_core PRIVATE Threads::Threads)

if(MSVC)
  target_compile_options(lookout_core PRIVATE /W4 /O2 /EHsc)
  target_compile_definitions(lookout_core PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
else()
  target_compile_options(lookout_core PRIVATE -Wall -Wextra -Werror -O3)
endif()

set(LOOKOUT_NODE_LIB "" CACHE FILEPATH "Optional path to node.lib import library on Windows MSVC")

if(LOOKOUT_BUILD_NODE_ADDON AND EXISTS "${LOOKOUT_NODE_INCLUDE_DIR}/node_api.h")
  add_library(lookout_native MODULE src/napi_bridge.cpp src/lookout_core.cpp)
  target_include_directories(lookout_native PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
    ${LOOKOUT_NODE_INCLUDE_DIR}
  )
  target_compile_definitions(lookout_native PRIVATE NODE_GYP_MODULE_NAME=lookout_native LOOKOUT_STATIC)
  if(MSVC)
    target_compile_options(lookout_native PRIVATE /W4 /O2 /EHsc)
    target_compile_definitions(lookout_native PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
    if(EXISTS "${LOOKOUT_NODE_LIB}")
      target_link_libraries(lookout_native PRIVATE "${LOOKOUT_NODE_LIB}")
    endif()
  else()
    target_compile_options(lookout_native PRIVATE -Wall -Wextra -Werror -O3)
  endif()
  target_link_libraries(lookout_native PRIVATE Threads::Threads)
  set_target_properties(lookout_native PROPERTIES PREFIX "" SUFFIX ".node")
endif()
