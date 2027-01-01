cmake_minimum_required(VERSION 3.22.1)
project("sonix_discord_rpc")

find_package(discord_partner_sdk REQUIRED CONFIG)

add_library(sonix_discord_rpc SHARED
    discord_rpc_jni.cpp
)

target_compile_features(sonix_discord_rpc PRIVATE cxx_std_17)

find_library(log-lib log)

target_link_libraries(sonix_discord_rpc
    discord_partner_sdk::discord_partner_sdk
    ${log-lib}
)
