#pragma once
#include <cstdint>

// KovaaK's, Unreal Engine 4.26. sha256 272222f07cc6e74a698f7df0b8fd93c1cdc8e497b06d3bec1ad53127d85d473a
namespace kvk::offsets
{
    using o = std::uint64_t;
    inline constexpr std::uint32_t build_timestamp = 0x6b1afa62;

    // Globals, relative to the module base
    inline constexpr o gworld = 0x52E2328, gnames = 0x5133140, gobjects = 0x51AB438;

    // Engine layout, not present in the property tables
    inline constexpr o object_class = 0x10, object_name = 0x18, struct_super = 0x40;
    inline constexpr o level_actors = 0x98, name_blocks = 0x10;

    // Read from the property tables of this executable
    inline constexpr o persistent_level = 0x30, levels = 0x138, game_instance = 0x180; // UWorld
    inline constexpr o local_players = 0x38, player_controller = 0x30;       // UGameInstance, UPlayer
    inline constexpr o pawn = 0x2A0, camera_manager = 0x2B8;                 // APlayerController
    inline constexpr o input_yaw_scale = 0x42C, input_pitch_scale = 0x430;  // APlayerController, written by KovaaK's from its sensitivity
    inline constexpr o camera_cache = 0x1AE0, camera_pov = 0x10;             // APlayerCameraManager
    inline constexpr o root_component = 0x130, relative_location = 0x11C;    // AActor, USceneComponent
    inline constexpr o capsule = 0x290;                                      // ACharacter
    inline constexpr o capsule_half_height = 0x460, capsule_radius = 0x464;  // UCapsuleComponent
    inline constexpr o team = 0xC00, health = 0xE58;                         // AMetaCharacter
    inline constexpr o current_head = 0xAD0, current_body = 0xAD8;

    // Read from the code of this executable
    inline constexpr o scenario_manager_scenario = 0x258;                    // UScenarioManager::CurrentScenario
    inline constexpr o scenario_play_type = 0x311;                           // 0 Challenge, 1 FreePlay, 2 Benchmark
    inline constexpr o camera_time = 0x0;                                    // FCameraCacheEntry::Timestamp
    inline constexpr o object_count = 0x14, object_item = 0x18;              // chunked object array, 65536 per chunk
}
