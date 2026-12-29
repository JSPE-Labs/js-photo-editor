(function(root) {
  const releases = Object.freeze([
  {
    "version": "0.0.1",
    "date": "2026-10-19",
    "suffix": "A",
    "integrationId": "web-merge-20261019-0430",
    "baseCommit": "17adf69823e221da38bdca3409fa6292d79c6625"
  },
  {
    "version": "0.0.2",
    "date": "2026-10-19",
    "suffix": "B",
    "integrationId": "web-panel-handles-20261019",
    "baseCommit": "76783fb57c2a41b75d64302831cd7284fae390b4"
  },
  {
    "version": "0.0.3",
    "date": "2026-10-19",
    "suffix": "C",
    "integrationId": "completed-features-20261019",
    "baseCommit": "af19a3ad1fb01140730aa6bf00dbbaf729530f66"
  },
  {
    "version": "0.0.4",
    "date": "2026-10-19",
    "suffix": "D",
    "integrationId": "branding-final-20261019",
    "baseCommit": "0bd116e4ddaad828111a5322321dd093e24b4c8d"
  },
  {
    "version": "0.0.5",
    "date": "2026-10-19",
    "suffix": "E",
    "integrationId": "mobile-ui-20261019",
    "baseCommit": "45dfe6a386500d8a260def94b091291bb742adbb"
  },
  {
    "version": "0.0.6",
    "date": "2026-10-19",
    "suffix": "F",
    "integrationId": "crop-interaction-20261019",
    "baseCommit": "f2f69251efa16bab9f9d83b1508ef826eb392a78"
  },
  {
    "version": "0.0.7",
    "date": "2026-10-19",
    "suffix": "G",
    "integrationId": "crop-controls-20261019",
    "baseCommit": "25ff413de26f2a7e7fd1f9f8eed9b7e776fec3fe"
  },
  {
    "version": "0.0.8",
    "date": "2026-10-20",
    "suffix": "A",
    "integrationId": "masking-empty-parent-20261019",
    "baseCommit": "35924003ab2176270e5953f45d7a4ec4375af38b"
  },
  {
    "version": "0.0.9",
    "date": "2026-10-20",
    "suffix": "B",
    "integrationId": "completed-batch-desktop-follow-20261020",
    "baseCommit": "f5552fb672cf61f68e6be78535680e70afe0b815",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.1.0",
        "recordSha256": "d4e9420e95f853b26e4120a14f6fa6f7cac487319eb8143b8477161f9851bf44"
      },
      "image": {
        "version": "0.1.0",
        "recordSha256": "a89a1642c8de154a22722e0d335f2129ce82ff3e26f9ab981db6db3f5b506d4e"
      },
      "render": {
        "version": "0.1.0",
        "recordSha256": "ec1c89b4cf46b70bf8efafbe2f9a3154ad6c6c8a9de05641679c645af22df4e1"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.0",
    "date": "2026-10-20",
    "suffix": "C",
    "integrationId": "desktop-after-completed-batch-20261020",
    "baseCommit": "37a8cf8b7850f651cbf681b4a33cf65e8d2ba9f7",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.1.0",
        "recordSha256": "d4e9420e95f853b26e4120a14f6fa6f7cac487319eb8143b8477161f9851bf44"
      },
      "image": {
        "version": "0.1.0",
        "recordSha256": "a89a1642c8de154a22722e0d335f2129ce82ff3e26f9ab981db6db3f5b506d4e"
      },
      "render": {
        "version": "0.1.0",
        "recordSha256": "ec1c89b4cf46b70bf8efafbe2f9a3154ad6c6c8a9de05641679c645af22df4e1"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.1",
    "date": "2026-10-20",
    "suffix": "D",
    "integrationId": "acs-phase1-model-option-20261020",
    "baseCommit": "de3c2b551cb966120c05e43edd3f45f238bf5101",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.1.0",
        "recordSha256": "a89a1642c8de154a22722e0d335f2129ce82ff3e26f9ab981db6db3f5b506d4e"
      },
      "render": {
        "version": "0.1.0",
        "recordSha256": "ec1c89b4cf46b70bf8efafbe2f9a3154ad6c6c8a9de05641679c645af22df4e1"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.2",
    "date": "2026-10-20",
    "suffix": "E",
    "integrationId": "acs-phase2-scene-source-20261020",
    "baseCommit": "9ed74a886767f3b7d98aa347cabe15f113a76d46",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.2.0",
        "recordSha256": "2c60750525d409709be21c11f965fba3e896426a140f85729ebe35843a89d306"
      },
      "render": {
        "version": "0.1.0",
        "recordSha256": "ec1c89b4cf46b70bf8efafbe2f9a3154ad6c6c8a9de05641679c645af22df4e1"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.3",
    "date": "2026-10-20",
    "suffix": "F",
    "integrationId": "acs-phase3-web-scene-work-20261020",
    "baseCommit": "d50f0a39653fc9d911ca7c454368fb12480cdf74",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.2.0",
        "recordSha256": "2c60750525d409709be21c11f965fba3e896426a140f85729ebe35843a89d306"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.4",
    "date": "2026-10-20",
    "suffix": "G",
    "integrationId": "acs-phase4-basic-tone-20261020",
    "baseCommit": "abbf995ba915b27942a8cdab79c4ee4a52e1977c",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.3.0",
        "recordSha256": "c2b43da1491418cd02e30a59ace484cd9d310396ed741c383a804fd97d680563"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.5",
    "date": "2026-10-20",
    "suffix": "H",
    "integrationId": "acs-phase5-relative-balance-20261020",
    "baseCommit": "5d5e0dcb6941b8552ed0043708cd0031add298b2",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.4.0",
        "recordSha256": "73c447d2ac085a30f285371d86a70c27064b41d9f18b5f71fc7005e1fd9056e3"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.6",
    "date": "2026-10-20",
    "suffix": "I",
    "integrationId": "acs-phase6-rgb-luma-curves-20261020",
    "baseCommit": "21da3ec8a1fb2759374f1579cd7feeac443d45ac",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.5.0",
        "recordSha256": "a1cdc0b65571828d0b815fa2aaca4d75a740b847c4a79e951e0a399afd8ab7dc"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.7",
    "date": "2026-10-20",
    "suffix": "J",
    "integrationId": "acs-phase7-oklab-color-20261020",
    "baseCommit": "a72101fafd8c0d275e586ca3b6280d9d907cc613",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.6.0",
        "recordSha256": "a306d00aed4b0c51ef1db9b8e05385e27cffbfb244943f406075ac86835e258d"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.8",
    "date": "2026-10-21",
    "suffix": "A",
    "integrationId": "acs-phase8-oklab-wheels-20261020",
    "baseCommit": "9c093c10fa2f40c0c9a96a45404d0afe13f2b106",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.7.0",
        "recordSha256": "f1fed90d0b70f11fc798cab2388ccd1c4d621fb73a96d93cbeec3d3947c0ecc0"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.1.9",
    "date": "2026-10-21",
    "suffix": "B",
    "integrationId": "lightcraft-neutral-gpu-20261021",
    "baseCommit": "b3e0c736f82360ffd96913a1f720b0acaa3544de",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.7.0",
        "recordSha256": "f1fed90d0b70f11fc798cab2388ccd1c4d621fb73a96d93cbeec3d3947c0ecc0"
      },
      "render": {
        "version": "0.2.0",
        "recordSha256": "d435eb519a90fafec64f9d408cf9ca2950ff09119338aa779781975787e29ad8"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.0",
    "date": "2026-10-21",
    "suffix": "C",
    "integrationId": "acs-phase9-scene-preview-latency-20261021",
    "baseCommit": "a320693355384ea02a1b4e47ed2cea6247797747",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.7.0",
        "recordSha256": "f1fed90d0b70f11fc798cab2388ccd1c4d621fb73a96d93cbeec3d3947c0ecc0"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.1",
    "date": "2026-10-21",
    "suffix": "D",
    "integrationId": "acs-phase10-cpu-oklab-kernel-20261021",
    "baseCommit": "ad4b4ad643a5819baad48e1a0102f0f1b9758942",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.7.1",
        "recordSha256": "3f2a97560e4eefcca3295028c8f5b2d45295cab62a3f28905fae4ed04c53e229"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.1.0",
        "recordSha256": "552008164c8a2ade62ed6a21b259c02cbfb9ca51771521c06826ef681778f5fa"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.2",
    "date": "2026-10-21",
    "suffix": "E",
    "integrationId": "acs-scene-output-targets-20261021",
    "baseCommit": "4a656d053c2e22327c9f6b92c56920d8a1c91df8",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.7.1",
        "recordSha256": "3f2a97560e4eefcca3295028c8f5b2d45295cab62a3f28905fae4ed04c53e229"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.2.0",
        "recordSha256": "3cc76d1742d342cfffc5284df3c32a7edf9d8293076e6a61df41c3b24cb7eae5"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.3",
    "date": "2026-10-21",
    "suffix": "F",
    "integrationId": "acs-phase11-sdr-gamut-map-20261021",
    "baseCommit": "52735ded2081f189825fc469b3eec2ace3f17f1d",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.8.0",
        "recordSha256": "77cedf602ad0f0a9e03bd4afd36b251216579253334b4d079cf5027810cceb23"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.2.0",
        "recordSha256": "3cc76d1742d342cfffc5284df3c32a7edf9d8293076e6a61df41c3b24cb7eae5"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.4",
    "date": "2026-10-21",
    "suffix": "G",
    "integrationId": "lightcraft-prefix-gpu-20261021",
    "baseCommit": "afefcb4388e68a374bf7bcd80f11d2705082a08e",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.2.0",
        "recordSha256": "540908614d59bcbe840d11ec05f5e3296df904f7b4872a03b6c297a2dc34a697"
      },
      "image": {
        "version": "0.8.0",
        "recordSha256": "77cedf602ad0f0a9e03bd4afd36b251216579253334b4d079cf5027810cceb23"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.2.0",
        "recordSha256": "3cc76d1742d342cfffc5284df3c32a7edf9d8293076e6a61df41c3b24cb7eae5"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.5",
    "date": "2026-10-21",
    "suffix": "H",
    "integrationId": "acs-work-roundtrip-20261021",
    "baseCommit": "e216de73982a16205e044baac2f3acaa5e797404",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.3.0",
        "recordSha256": "90ef3bf81c2ffece9f3ca41afb644cd1aabcae2163203c84942c2a538b969979"
      },
      "image": {
        "version": "0.8.0",
        "recordSha256": "77cedf602ad0f0a9e03bd4afd36b251216579253334b4d079cf5027810cceb23"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.2.0",
        "recordSha256": "3cc76d1742d342cfffc5284df3c32a7edf9d8293076e6a61df41c3b24cb7eae5"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.6",
    "date": "2026-10-21",
    "suffix": "I",
    "integrationId": "acs-phase12-source-wb-20261021",
    "baseCommit": "f369523b040cf1a095508f2613e571a23eb2a458",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.3.0",
        "recordSha256": "90ef3bf81c2ffece9f3ca41afb644cd1aabcae2163203c84942c2a538b969979"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.2.0",
        "recordSha256": "3cc76d1742d342cfffc5284df3c32a7edf9d8293076e6a61df41c3b24cb7eae5"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.7",
    "date": "2026-10-21",
    "suffix": "J",
    "integrationId": "acs-linear-exr-output-20261021",
    "baseCommit": "903bc9036156924b6407964c1f45c0062fc31aff",
    "components": {
      "ui": {
        "version": "0.1.0",
        "recordSha256": "b5738ac11c9febcb06c0f5e3378a2c6c8ed0ff744429656663752e0b5fc9c2d1"
      },
      "edit": {
        "version": "0.3.0",
        "recordSha256": "90ef3bf81c2ffece9f3ca41afb644cd1aabcae2163203c84942c2a538b969979"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.3.0",
        "recordSha256": "4c77255b393a48dfcced9aa217063e79c4d4b86d5cad375e9eec88101b8f79b6"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.8",
    "date": "2026-10-22",
    "suffix": "A",
    "integrationId": "liveview-status-20261022",
    "baseCommit": "e1e6a47a63644aa931a4dd61011b0a35c8aa2086",
    "components": {
      "ui": {
        "version": "0.1.1",
        "recordSha256": "015c0a9566d293693c9eae6585f5f7990ea491274641951817baa2bf427f1d11"
      },
      "edit": {
        "version": "0.3.0",
        "recordSha256": "90ef3bf81c2ffece9f3ca41afb644cd1aabcae2163203c84942c2a538b969979"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.3.0",
        "recordSha256": "4c77255b393a48dfcced9aa217063e79c4d4b86d5cad375e9eec88101b8f79b6"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.2.9",
    "date": "2026-10-22",
    "suffix": "B",
    "integrationId": "acs-resume-20261022",
    "baseCommit": "35b6ea4e8025409979211061c360ffa9c2b3b8b2",
    "components": {
      "ui": {
        "version": "0.1.1",
        "recordSha256": "015c0a9566d293693c9eae6585f5f7990ea491274641951817baa2bf427f1d11"
      },
      "edit": {
        "version": "0.5.0",
        "recordSha256": "fd1e7893b11102837f83e0dce390c35d5e33dac2712bf839e28917d29416cd2b"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.1",
        "recordSha256": "e4edc2a9e386e2e6d4670d9d454b9e1b88a50909a52153a7f03e6e60413646d9"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.3.0",
    "date": "2026-10-22",
    "suffix": "C",
    "integrationId": "mobile-scope-recovery-20261022",
    "baseCommit": "c58fe46dddfb32aa3b7020db30ed817cd17ad069",
    "components": {
      "ui": {
        "version": "0.1.1",
        "recordSha256": "015c0a9566d293693c9eae6585f5f7990ea491274641951817baa2bf427f1d11"
      },
      "edit": {
        "version": "0.5.0",
        "recordSha256": "fd1e7893b11102837f83e0dce390c35d5e33dac2712bf839e28917d29416cd2b"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.2",
        "recordSha256": "8a69992b5e45d6a540f1a8f0f5153b2e389f52f5522a620af8688843a2eeed31"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.3.1",
    "date": "2026-10-22",
    "suffix": "D",
    "integrationId": "mobile-scope-owner-followup-20261022",
    "baseCommit": "5c38e95e6cc42797ec3744f279ab3c5116d45808",
    "components": {
      "ui": {
        "version": "0.1.1",
        "recordSha256": "015c0a9566d293693c9eae6585f5f7990ea491274641951817baa2bf427f1d11"
      },
      "edit": {
        "version": "0.5.0",
        "recordSha256": "fd1e7893b11102837f83e0dce390c35d5e33dac2712bf839e28917d29416cd2b"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.2.2",
        "recordSha256": "8a69992b5e45d6a540f1a8f0f5153b2e389f52f5522a620af8688843a2eeed31"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.3.2",
    "date": "2026-10-22",
    "suffix": "E",
    "integrationId": "display-diagnostic-20261022",
    "baseCommit": "e42a1b112cedf49c75aeac4dd76b2d27bc230070",
    "components": {
      "ui": {
        "version": "0.1.1",
        "recordSha256": "015c0a9566d293693c9eae6585f5f7990ea491274641951817baa2bf427f1d11"
      },
      "edit": {
        "version": "0.5.0",
        "recordSha256": "fd1e7893b11102837f83e0dce390c35d5e33dac2712bf839e28917d29416cd2b"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.4.0",
    "date": "2026-10-22",
    "suffix": "F",
    "integrationId": "context-properties-ui-20261022",
    "baseCommit": "4bf11c886ca3ea5073e543b9ed895e40ba2f4f1c",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.2.0",
        "recordSha256": "31abda6a035f2436799590458a5b79531617f0b8f99ff609be460b7641fbfc51"
      },
      "edit": {
        "version": "0.5.0",
        "recordSha256": "fd1e7893b11102837f83e0dce390c35d5e33dac2712bf839e28917d29416cd2b"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.4.1",
    "date": "2026-10-22",
    "suffix": "G",
    "integrationId": "acs-pristine-default-integration-20261022",
    "baseCommit": "180d039e9e14c0a9714a959e1595c2bd1c808a0b",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.2.0",
        "recordSha256": "31abda6a035f2436799590458a5b79531617f0b8f99ff609be460b7641fbfc51"
      },
      "edit": {
        "version": "0.5.2",
        "recordSha256": "c1b48e8375ca01912f01b12852690631b6d8ece6f5dc4d6ad6da0629492ec604"
      },
      "image": {
        "version": "0.9.0",
        "recordSha256": "d49850cd332c6dde881029c670cf6dbffef32238657772393d5c071ec1ee713b"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.5.0",
    "date": "2026-10-23",
    "suffix": "A",
    "integrationId": "acs-lut-integration-20261023",
    "baseCommit": "ef9805caebf82c9e2669257bb4ef2f3f65625fd7",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.2.0",
        "recordSha256": "31abda6a035f2436799590458a5b79531617f0b8f99ff609be460b7641fbfc51"
      },
      "edit": {
        "version": "0.5.2",
        "recordSha256": "c1b48e8375ca01912f01b12852690631b6d8ece6f5dc4d6ad6da0629492ec604"
      },
      "image": {
        "version": "0.10.0",
        "recordSha256": "089c286e9bb3f00d57e781f3d2abba51d0487aa447866d9d2e77e22c5aee6e6f"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.5.1",
    "date": "2026-10-23",
    "suffix": "B",
    "integrationId": "ainr-delta-work-state-20261023",
    "baseCommit": "076baa03ad457a64778665d0a09e76718330afd9",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.2.0",
        "recordSha256": "31abda6a035f2436799590458a5b79531617f0b8f99ff609be460b7641fbfc51"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.10.0",
        "recordSha256": "089c286e9bb3f00d57e781f3d2abba51d0487aa447866d9d2e77e22c5aee6e6f"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.4.0",
        "recordSha256": "25cc41e3613d9c48e4a1b097796ece61848f985386731a1fd01abacc21059b42"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.5.2",
    "date": "2026-10-23",
    "suffix": "C",
    "integrationId": "acs-io-lut-completion-20261023",
    "baseCommit": "793dd3bcfff49eae154a8e338c7573d6afdb1561",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.2.0",
        "recordSha256": "31abda6a035f2436799590458a5b79531617f0b8f99ff609be460b7641fbfc51"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.10.0",
        "recordSha256": "089c286e9bb3f00d57e781f3d2abba51d0487aa447866d9d2e77e22c5aee6e6f"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.6.0",
    "date": "2026-10-23",
    "suffix": "D",
    "integrationId": "common-work-queue-20261023",
    "baseCommit": "aa6b05d8648d9bb1b882eb72166594e1c9e54298",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.10.0",
        "recordSha256": "089c286e9bb3f00d57e781f3d2abba51d0487aa447866d9d2e77e22c5aee6e6f"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.6.1",
    "date": "2026-10-23",
    "suffix": "E",
    "integrationId": "ainr-signed-bayer-scene-consumer-20261022",
    "baseCommit": "f27c133b4f6e0b101cee71e0e21b8ee8a4ccc054",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.11.0",
        "recordSha256": "7b62f276fb2bce58341350d437718ce326c11984df0143c858f07d1b90f8d967"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.6.2",
    "date": "2026-10-23",
    "suffix": "F",
    "integrationId": "ainr-native-rust-first-20261023",
    "baseCommit": "c86ded7c32c61d1c21902c84ad70cc534383e0cf",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.0",
        "recordSha256": "6213d34b0831985fbaf4104c337f329772e74a6c21c6cce3054ea5539c8fcafe"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.1.0",
        "recordSha256": "68490c36711dd92d30b44cbfc273de58d971b2e9c7f5ab3a715da56836b65426"
      }
    }
  },
  {
    "version": "0.7.0",
    "date": "2026-10-23",
    "suffix": "G",
    "integrationId": "desktop-ainr-e2e-20261023",
    "baseCommit": "6a9e9f1e9e4188605e52b18a8b6aed4b8ad02b79",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.0",
        "recordSha256": "6213d34b0831985fbaf4104c337f329772e74a6c21c6cce3054ea5539c8fcafe"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.7.1",
    "date": "2026-10-23",
    "suffix": "H",
    "integrationId": "ainr-native-gpu-profile-20261023",
    "baseCommit": "fa36221888e20da10d3b04471967e03d6f3e2bc8",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.1",
        "recordSha256": "ea53dcae00697d5a7be2f05abf52ed39b4823cd7c749d61a872b64b60e852e7b"
      },
      "render": {
        "version": "0.3.0",
        "recordSha256": "b4fc125ee2daab0dd4b6c4f416379988e2a0a6d04537c2847541a8b256e2071a"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.7.2",
    "date": "2026-10-23",
    "suffix": "I",
    "integrationId": "completed-render-cache-20261023",
    "baseCommit": "db7dbb62da040463a11bcb83aa949b89a06ba090",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.2",
        "recordSha256": "1eda320adaa54b1d82626da3f4652733c7068349b6b4f232ff08d0848d77ba68"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.5.0",
        "recordSha256": "c7c39ea166c32d8efbb022dbd7ea045e3365dbbb8376eda39ef4b240dd43d4fc"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.8.0",
    "date": "2026-10-23",
    "suffix": "J",
    "integrationId": "lightroom-catalog-import-20261023",
    "baseCommit": "593df1515388136e4cd12e463f30ed6eff4f45aa",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.3.0",
        "recordSha256": "3051b4c75d3de9cd62a92e001955c9ba36e38821b047fd91f2c03ee02d287c17"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.2",
        "recordSha256": "1eda320adaa54b1d82626da3f4652733c7068349b6b4f232ff08d0848d77ba68"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.6.0",
        "recordSha256": "7dc2a204b41899844b839512905bec2392df34c68b430c411dd143c287beb37d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.8.1",
    "date": "2026-10-23",
    "suffix": "K",
    "integrationId": "user-feedback-20261023-hdr-ui",
    "baseCommit": "1f8bd1c9ca771ca6933437bbe37358f923129702",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.1",
        "recordSha256": "155ba343d97026d435f63f45860cf64ea47b9412a838b2573220e2928685fa8f"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.2",
        "recordSha256": "1eda320adaa54b1d82626da3f4652733c7068349b6b4f232ff08d0848d77ba68"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.6.0",
        "recordSha256": "7dc2a204b41899844b839512905bec2392df34c68b430c411dd143c287beb37d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.8.2",
    "date": "2026-10-23",
    "suffix": "L",
    "integrationId": "raw-highlight-source-recovery-20261023",
    "baseCommit": "2513cd3a12e3f167c534bb822f28de7419b28266",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.1",
        "recordSha256": "155ba343d97026d435f63f45860cf64ea47b9412a838b2573220e2928685fa8f"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.3",
        "recordSha256": "537f006321069b8c25fa8044385bd808f7a895a27cca42ff849d26fb4a3ab4fd"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.6.0",
        "recordSha256": "7dc2a204b41899844b839512905bec2392df34c68b430c411dd143c287beb37d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.8.3",
    "date": "2026-10-23",
    "suffix": "M",
    "integrationId": "lightroom-real-catalog-validation-20261023",
    "baseCommit": "5a68a218152a73d18cdbd476ff8a12658a026f31",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.3.1",
        "recordSha256": "155ba343d97026d435f63f45860cf64ea47b9412a838b2573220e2928685fa8f"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.3",
        "recordSha256": "537f006321069b8c25fa8044385bd808f7a895a27cca42ff849d26fb4a3ab4fd"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.6.1",
        "recordSha256": "f626a851bf258488be131c7f696c34f6b4fd0651ec3bb6e5aca9cfaa714875eb"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.2.0",
        "recordSha256": "67572cd848a1406af799387cef4ee059b34ec27cb4637b0930f7ec7714c02b23"
      }
    }
  },
  {
    "version": "0.9.0",
    "date": "2026-10-23",
    "suffix": "N",
    "integrationId": "desktop-popup-native-hdr-20261023",
    "baseCommit": "8808c7f4cb4efc110e03e4cd0e200723bf238b86",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.3.1",
        "recordSha256": "155ba343d97026d435f63f45860cf64ea47b9412a838b2573220e2928685fa8f"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.3",
        "recordSha256": "537f006321069b8c25fa8044385bd808f7a895a27cca42ff849d26fb4a3ab4fd"
      },
      "render": {
        "version": "0.3.1",
        "recordSha256": "90fd8d43c3f95ede6923493168039d74b0714de21d8d5647ca9ed78b3ca3fdd8"
      },
      "io": {
        "version": "0.6.1",
        "recordSha256": "f626a851bf258488be131c7f696c34f6b4fd0651ec3bb6e5aca9cfaa714875eb"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.0",
        "recordSha256": "25f30223601d8b62bc82a798d5931a218af6632ca7319af7d8510b4e05d36793"
      }
    }
  },
  {
    "version": "0.10.0",
    "date": "2026-10-23",
    "suffix": "O",
    "integrationId": "curve-desktop-followup-20261023",
    "baseCommit": "647f06f8ab4e62caa3bc2bf375a81edc1f50d1bf",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.3.1",
        "recordSha256": "155ba343d97026d435f63f45860cf64ea47b9412a838b2573220e2928685fa8f"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.3",
        "recordSha256": "537f006321069b8c25fa8044385bd808f7a895a27cca42ff849d26fb4a3ab4fd"
      },
      "render": {
        "version": "0.4.0",
        "recordSha256": "5da8ebde14730c928078c562c722ae50f935b10be43fbdc9fd6e0fd6daeba535"
      },
      "io": {
        "version": "0.6.1",
        "recordSha256": "f626a851bf258488be131c7f696c34f6b4fd0651ec3bb6e5aca9cfaa714875eb"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.1",
        "recordSha256": "4282d2843362f7d519ba64262ef3ed7c301c7449b130d330b6dd15b98ad0806c"
      }
    }
  },
  {
    "version": "0.11.0",
    "date": "2026-10-24",
    "suffix": "A",
    "integrationId": "completed-four-20261024",
    "baseCommit": "6b443a119e4e5110a537f7446f6a0b29c215b7e3",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.4",
        "recordSha256": "be3badc428ef1e321b615e4aec81f862b550317eb32d9488ee862aa3612d003a"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.1",
        "recordSha256": "4282d2843362f7d519ba64262ef3ed7c301c7449b130d330b6dd15b98ad0806c"
      }
    }
  },
  {
    "version": "0.11.1",
    "date": "2026-10-24",
    "suffix": "B",
    "integrationId": "desktop-sdr-white-20261024",
    "baseCommit": "fd14de2e1477cf42791ff7d8248b4b7fa47d1bd6",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.4",
        "recordSha256": "be3badc428ef1e321b615e4aec81f862b550317eb32d9488ee862aa3612d003a"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.2",
        "recordSha256": "af0d7c180b0bff7e1a461fb12b8eaf332f4c95d879c8eee0be16ccfecac0586d"
      }
    }
  },
  {
    "version": "0.11.2",
    "date": "2026-10-24",
    "suffix": "C",
    "integrationId": "desktop-latest-nr-20261024",
    "baseCommit": "0b6adf4aec15ca21f2b4bca65d754e82f6001450",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.4",
        "recordSha256": "be3badc428ef1e321b615e4aec81f862b550317eb32d9488ee862aa3612d003a"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.3",
    "date": "2026-10-24",
    "suffix": "D",
    "integrationId": "raw-horizontal-20261024",
    "baseCommit": "18d1f963da4ffb3de6d1a998c9c3aaf838f8142a",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.5",
        "recordSha256": "475a3be1768411c94f8fc3b307d430e1da7dc7e1a65b52f69a018d0fcd02c39a"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.4",
    "date": "2026-10-24",
    "suffix": "E",
    "integrationId": "retired-navigator-surface-20261024",
    "baseCommit": "a45fa9c8b6ca30c4f7ffae8e48a51cec6b5d39f8",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.5",
        "recordSha256": "475a3be1768411c94f8fc3b307d430e1da7dc7e1a65b52f69a018d0fcd02c39a"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.5",
    "date": "2026-10-24",
    "suffix": "F",
    "integrationId": "hdr-boundary-20261024",
    "baseCommit": "58304cf94b5291c2f25eeb8cda4d2dc1ebcbcb07",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.7.0",
        "recordSha256": "a8b13862e9f3a59a55d51ac51c38d3dd1d1925c186569d7bc30ea1281568247d"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.6",
    "date": "2026-10-24",
    "suffix": "G",
    "integrationId": "filmstrip-thumbnail-20261024",
    "baseCommit": "7f56e75ed25b681a6da47290e7ecf1fb6a720574",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.0",
        "recordSha256": "9be30c6e3bdb61f1939d36c1a66c00de19c9cd5280b47481e193a962cc85c8db"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.7",
    "date": "2026-10-24",
    "suffix": "H",
    "integrationId": "profile-work-compatibility-20261024",
    "baseCommit": "245adc28b877e5a6425c76afb7e7aa234e6d6ced",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.0",
        "recordSha256": "1ac5dae52cf80fd4e382bb63b71dc24f17d501bf6058b1443d5d585edfed9f9a"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.8",
    "date": "2026-10-25",
    "suffix": "A",
    "integrationId": "ui-control-refinements-20261025",
    "baseCommit": "cb2f83cd380d60ec80060553c664f90ae6ccd2ba",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.1",
        "recordSha256": "d8de0e3557e168113bff932d6379fe07af10296b8f233b2495844f10f10eab22"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.1",
        "recordSha256": "3febff4bf57408cf9297c9807b2b907990b0bcb57a4b1fae2bb2b22ac6c16f02"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.9",
    "date": "2026-10-25",
    "suffix": "B",
    "integrationId": "render-hdr-mode-transition-20261025",
    "baseCommit": "1dc5e9b8801583b3d452ab3d5e133b9fb4a6d3d4",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.1",
        "recordSha256": "d8de0e3557e168113bff932d6379fe07af10296b8f233b2495844f10f10eab22"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.10",
    "date": "2026-10-25",
    "suffix": "C",
    "integrationId": "mobile-ui041-regression-20261025",
    "baseCommit": "9e09fbd5b4cdbc820bad9ee70e5827c91254a5f6",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.1",
        "recordSha256": "d8de0e3557e168113bff932d6379fe07af10296b8f233b2495844f10f10eab22"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.11",
    "date": "2026-10-25",
    "suffix": "D",
    "integrationId": "desktop-ui041-adoption-20261025",
    "baseCommit": "5bf0884c36779346a2e84ff25df5912b0fc68ae1",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.1",
        "recordSha256": "d8de0e3557e168113bff932d6379fe07af10296b8f233b2495844f10f10eab22"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.12",
    "date": "2026-10-25",
    "suffix": "E",
    "integrationId": "ui-design-contract-integration-20261025",
    "baseCommit": "fe807286990cf914936211878ae18cc13a9e60be",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.2",
        "recordSha256": "2a2af739b9f2eca95f5da42ce6ed1934d8cf69ce351a84aa16d751049475dd93"
      },
      "edit": {
        "version": "0.6.1",
        "recordSha256": "9006c6a22f6861abe8b0c026b48470167ead3f9327b842b58ffbaa43c5884f4a"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.13",
    "date": "2026-10-25",
    "suffix": "F",
    "integrationId": "edit-state-contract-integration-20261025",
    "baseCommit": "027e480c9c191c52f1db3bd3c865475824eb42e3",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.2",
        "recordSha256": "2a2af739b9f2eca95f5da42ce6ed1934d8cf69ce351a84aa16d751049475dd93"
      },
      "edit": {
        "version": "0.6.2",
        "recordSha256": "7141a2bbec440672acfcfd9a2a572f15384511f1a6e83a88967e6f3ce0d14654"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.0",
        "recordSha256": "0a8dcc74bf866d1d247651ad89efaf5acc38390d2cea679fb3042db1fbfc881f"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.14",
    "date": "2026-10-30",
    "suffix": "A",
    "integrationId": "bc-boundary-batch-20261030",
    "baseCommit": "90b925de4f21d0ae748f847f832146a2cbfe7b04",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.3",
        "recordSha256": "7aac8e283d31c2a08dd45178439def241eb1d3a7f141131d74eac6d800ceebb9"
      },
      "edit": {
        "version": "0.6.2",
        "recordSha256": "7141a2bbec440672acfcfd9a2a572f15384511f1a6e83a88967e6f3ce0d14654"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.2",
        "recordSha256": "4e066caef079dbe15f179daf1a0e196353160750ade8f8a7c28c4ab1e72a777f"
      },
      "io": {
        "version": "0.8.1",
        "recordSha256": "4e120f48be4e39f118fbc105b969ede4b9877cd8aea5a0d8cc17a1e5da601b80"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.15",
    "date": "2026-10-30",
    "suffix": "B",
    "integrationId": "compat-revisions-batch-20261030",
    "baseCommit": "b09242984ff5549aa4d22769ee25a703caaa70e3",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.6.4",
        "recordSha256": "ddd00a901b11bddeec144402979668f4219f8a004c00f25452a93d3cd4cc5070"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.8.2",
        "recordSha256": "501bfa6288c77299ef5719dcf622f0ac00cfbe2b74da0ee18e09ee15e20b8f73"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.16",
    "date": "2026-10-30",
    "suffix": "C",
    "integrationId": "lut-compat-integration-20261030",
    "baseCommit": "d17dd2b534897353bbc29206e8967d577f38bfea",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.6.4",
        "recordSha256": "ddd00a901b11bddeec144402979668f4219f8a004c00f25452a93d3cd4cc5070"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.8.3",
        "recordSha256": "2c5bfeb7b7def0fdb8fb4469542eafefd781daa11330ddeb34213db048bc2be3"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.17",
    "date": "2026-10-31",
    "suffix": "A",
    "integrationId": "io-bc05-library-backup-recovery-20261031",
    "baseCommit": "064795dea1e2d9787c664cac498d2c923b1adbba",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.6.4",
        "recordSha256": "ddd00a901b11bddeec144402979668f4219f8a004c00f25452a93d3cd4cc5070"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.8.4",
        "recordSha256": "89172b72544ec1851e4929175aa2a3f41bdfc3f0a3fad6ce7a3985b20c13958e"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.18",
    "date": "2026-10-31",
    "suffix": "B",
    "integrationId": "bc02-work-mask-compat-integration-20261031",
    "baseCommit": "285b4cdfccf338c01ef4032215ecfbe2ee7c5b1e",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.6.5",
        "recordSha256": "da017429187c73ffd8fd79e4534d8f8664fe3dfe3e107fb28686fb447983754c"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.8.4",
        "recordSha256": "89172b72544ec1851e4929175aa2a3f41bdfc3f0a3fad6ce7a3985b20c13958e"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.19",
    "date": "2026-10-31",
    "suffix": "C",
    "integrationId": "desktop-json-roundtrip-compat-20261031",
    "baseCommit": "be1bf4c9bea00c05cda1be8b32688d0d97e4239b",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.6.5",
        "recordSha256": "da017429187c73ffd8fd79e4534d8f8664fe3dfe3e107fb28686fb447983754c"
      },
      "image": {
        "version": "0.12.6",
        "recordSha256": "46e695a73e43cf0ba2aec4e44f5c02eab2ab53c2734d27d69129a74109053216"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.8.4",
        "recordSha256": "89172b72544ec1851e4929175aa2a3f41bdfc3f0a3fad6ce7a3985b20c13958e"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.11.20",
    "date": "2026-10-31",
    "suffix": "D",
    "integrationId": "dataflow-closed-source-batch-20261031",
    "baseCommit": "c0babfaedd2f71d772ca43be915bcf9e27d0d428",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.14.0",
        "recordSha256": "fa5f8fcfb3ea184425e7c74834fdb6ff357af7b1d0518f1ef512dd206219a726"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.12.0",
    "date": "2026-10-31",
    "suffix": "E",
    "integrationId": "desktop-dataflow-local-adoption-20261031",
    "baseCommit": "a161744872a935dc7cd17dab654d16245b48bdd7",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.14.0",
        "recordSha256": "fa5f8fcfb3ea184425e7c74834fdb6ff357af7b1d0518f1ef512dd206219a726"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.3.3",
        "recordSha256": "8036b917c1dfd51a272ab975046de842032a7955dac8d28894bcea75e1f67a7e"
      }
    }
  },
  {
    "version": "0.12.1",
    "date": "2026-11-01",
    "suffix": "A",
    "integrationId": "mm-resource-policy-normal-batch-20261101",
    "baseCommit": "f9968cdaef1d124d259b0d4ca1a0672273fd789d",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.4.4",
        "recordSha256": "23653bd477b4fd17eb1f5c510e62b857d2af33c51e396075ece7d35736807a13"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.14.0",
        "recordSha256": "fa5f8fcfb3ea184425e7c74834fdb6ff357af7b1d0518f1ef512dd206219a726"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.1",
        "recordSha256": "c5e8ed5f34137d9161274a6be9c94cf07dd449a3fe1682847192e194c0edddb0"
      }
    }
  },
  {
    "version": "0.12.2",
    "date": "2026-11-01",
    "suffix": "B",
    "integrationId": "bc09-browser-boundary-fixes-20261101",
    "baseCommit": "761b3e284c78f798df97204bad94ff3073962c64",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.1",
        "recordSha256": "e9ba735a9dd17df9ca7029a0ef2ad86cc552a0d544222f8598013f0a63cedfa0"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.14.0",
        "recordSha256": "fa5f8fcfb3ea184425e7c74834fdb6ff357af7b1d0518f1ef512dd206219a726"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.1",
        "recordSha256": "c5e8ed5f34137d9161274a6be9c94cf07dd449a3fe1682847192e194c0edddb0"
      }
    }
  },
  {
    "version": "0.12.3",
    "date": "2026-11-01",
    "suffix": "C",
    "integrationId": "f050-production-and-curve-cache-20261101",
    "baseCommit": "65681bed750ef67f864f41e5a2659a892b36e0d6",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.1",
        "recordSha256": "e9ba735a9dd17df9ca7029a0ef2ad86cc552a0d544222f8598013f0a63cedfa0"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.15.1",
        "recordSha256": "68e46ab56fe7c4b7fc34c40727dd60674053cebafb84355d3ce302c916434aa4"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.13.0",
    "date": "2026-11-01",
    "suffix": "D",
    "integrationId": "liveview-progress-and-cpu-hdr-display-20261101",
    "baseCommit": "8a68b85503e78ce81c26e7f9f2b506b170eadcd9",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.7.3",
        "recordSha256": "e65b5095341ca7e6ce048752c133ee2807099f1a906841ee924a68bba7579f24"
      },
      "image": {
        "version": "0.15.1",
        "recordSha256": "68e46ab56fe7c4b7fc34c40727dd60674053cebafb84355d3ce302c916434aa4"
      },
      "render": {
        "version": "0.4.3",
        "recordSha256": "26c446da13cc023e14a9079d0e8352a710981a18e28ad9f9cbc85d15c21d1465"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.14.0",
    "date": "2026-11-01",
    "suffix": "E",
    "integrationId": "hdr-terminal-mobile-policy-20261101",
    "baseCommit": "d73b3f9bc0dc49953fd9203fe6bef6a5fce64ec5",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.7.5",
        "recordSha256": "78fd85f15d3eca4e78db8a90cc5230937e6f05d22aa10e0d4e8271ccac4ba16d"
      },
      "image": {
        "version": "0.15.2",
        "recordSha256": "ed16703c30670ec47b4652cef1e0ebe1029b1012dbe0f03115a8170b34b61e9c"
      },
      "render": {
        "version": "0.6.0",
        "recordSha256": "eba8f230f318ccb83c16fc55f3d417c5b579f03c99d0998d23aea151a425ea6c"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.15.0",
    "date": "2026-11-02",
    "suffix": "A",
    "integrationId": "mobile-raw-and-web-support-20261102",
    "baseCommit": "686914b68a7d0efd865bffc9dd5c3591ff1c9a02",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.7.5",
        "recordSha256": "78fd85f15d3eca4e78db8a90cc5230937e6f05d22aa10e0d4e8271ccac4ba16d"
      },
      "image": {
        "version": "0.15.2",
        "recordSha256": "ed16703c30670ec47b4652cef1e0ebe1029b1012dbe0f03115a8170b34b61e9c"
      },
      "render": {
        "version": "0.6.0",
        "recordSha256": "eba8f230f318ccb83c16fc55f3d417c5b579f03c99d0998d23aea151a425ea6c"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.16.0",
    "date": "2026-11-02",
    "suffix": "B",
    "integrationId": "web-ainr-portable-runtime-20261102",
    "baseCommit": "16b1b7b52f3629023fbc72b3df1871bb95db297f",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.7.5",
        "recordSha256": "78fd85f15d3eca4e78db8a90cc5230937e6f05d22aa10e0d4e8271ccac4ba16d"
      },
      "image": {
        "version": "0.16.0",
        "recordSha256": "4eabf080b47cd0a613aadd9576d9b3397e004eb3f7557a2f2c27cbdca3507ebd"
      },
      "render": {
        "version": "0.6.0",
        "recordSha256": "eba8f230f318ccb83c16fc55f3d417c5b579f03c99d0998d23aea151a425ea6c"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.17.0",
    "date": "2026-11-02",
    "suffix": "C",
    "integrationId": "ainr-consumer-and-preview-buffers-20261102",
    "baseCommit": "c98f2ff771e0f0e51d673c8e0a76c30dc0eaf364",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.0",
        "recordSha256": "fec06f1ce0e05f8d522c4f88ee023bc424d6929c8aaff8e17745a84eda8b930e"
      },
      "image": {
        "version": "0.16.1",
        "recordSha256": "0b230486b1547418276d35d4837d73f1f7363ab19c0ea1e666b005813353c28a"
      },
      "render": {
        "version": "0.6.1",
        "recordSha256": "ff41e50d8a733e014e95d080368ee24d7a72b4069def1ad746d36db960449bd3"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.2",
        "recordSha256": "ee85a99422b80b898952cf169282d43233eaf8dfab3c1459a813e5dd17edf97b"
      }
    }
  },
  {
    "version": "0.17.1",
    "date": "2026-11-02",
    "suffix": "D",
    "integrationId": "portable-provider-and-windows-host-20261102",
    "baseCommit": "1df221b750ee1b7baf14e7161090e52d10bfd190",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.1",
        "recordSha256": "9d4f8fdca12a52829a1469b2f99f1ccd2ec3f0ad23c48e2ef09bfda4487575e9"
      },
      "image": {
        "version": "0.16.1",
        "recordSha256": "0b230486b1547418276d35d4837d73f1f7363ab19c0ea1e666b005813353c28a"
      },
      "render": {
        "version": "0.6.1",
        "recordSha256": "ff41e50d8a733e014e95d080368ee24d7a72b4069def1ad746d36db960449bd3"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.3",
        "recordSha256": "1a3cbe9d8077f8665597a2b3254eba601886b339f4c18280eefb8e9104cf8728"
      }
    }
  },
  {
    "version": "0.17.2",
    "date": "2026-11-02",
    "suffix": "E",
    "integrationId": "gpu-hotpixel-source-20261102",
    "baseCommit": "ee7960718ee311629049851b9fdc5f00c289b835",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.1",
        "recordSha256": "9d4f8fdca12a52829a1469b2f99f1ccd2ec3f0ad23c48e2ef09bfda4487575e9"
      },
      "image": {
        "version": "0.16.4",
        "recordSha256": "01a435d06df9f4b5ee5bd2cd0a36e1c18ee540e584b786ed6674829c289e352a"
      },
      "render": {
        "version": "0.6.1",
        "recordSha256": "ff41e50d8a733e014e95d080368ee24d7a72b4069def1ad746d36db960449bd3"
      },
      "io": {
        "version": "0.9.3",
        "recordSha256": "e6464520e878e115a3887d9356887f88c207922001b917d789b4b7589cb42138"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.3",
        "recordSha256": "1a3cbe9d8077f8665597a2b3254eba601886b339f4c18280eefb8e9104cf8728"
      }
    }
  },
  {
    "version": "0.17.3",
    "date": "2026-11-02",
    "suffix": "F",
    "integrationId": "nn-batch-raster-io-inputs-20261102",
    "baseCommit": "e8dd653c3944396d2e82588e1fc4f4587fc83078",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.1",
        "recordSha256": "9d4f8fdca12a52829a1469b2f99f1ccd2ec3f0ad23c48e2ef09bfda4487575e9"
      },
      "image": {
        "version": "0.16.5",
        "recordSha256": "bc084a4b08fac810d1e02b0cdbbb6fca193b254989a8b8dc5cb5f3e009681461"
      },
      "render": {
        "version": "0.6.3",
        "recordSha256": "fdc4ffcdc533bdf68506eb35e75323e64053fc5349fc58101e45987e169888a3"
      },
      "io": {
        "version": "0.11.0",
        "recordSha256": "f7cfb808297043241571326ef64c780dbbe8e1c99a030dc7870d9d7602f46f0a"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.3",
        "recordSha256": "1a3cbe9d8077f8665597a2b3254eba601886b339f4c18280eefb8e9104cf8728"
      }
    }
  },
  {
    "version": "0.17.4",
    "date": "2026-11-02",
    "suffix": "G",
    "integrationId": "mobile-model-recovery-and-io-proof-inputs-20261102",
    "baseCommit": "f8c6d5dd03597cd926d2af7fc34290215b022492",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.1",
        "recordSha256": "9d4f8fdca12a52829a1469b2f99f1ccd2ec3f0ad23c48e2ef09bfda4487575e9"
      },
      "image": {
        "version": "0.16.5",
        "recordSha256": "bc084a4b08fac810d1e02b0cdbbb6fca193b254989a8b8dc5cb5f3e009681461"
      },
      "render": {
        "version": "0.6.3",
        "recordSha256": "fdc4ffcdc533bdf68506eb35e75323e64053fc5349fc58101e45987e169888a3"
      },
      "io": {
        "version": "0.11.3",
        "recordSha256": "9b9c53c3dce534e26339d2df50d61655390f8c4c436a7a8eff853eada9d1e8db"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.3",
        "recordSha256": "1a3cbe9d8077f8665597a2b3254eba601886b339f4c18280eefb8e9104cf8728"
      }
    }
  },
  {
    "version": "0.17.5",
    "date": "2026-11-02",
    "suffix": "H",
    "integrationId": "render-qualified-jpeg-window-20261102",
    "baseCommit": "d3d38a5969648ded9d9f651a1dfffe8e330eb980",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.1",
        "recordSha256": "9d4f8fdca12a52829a1469b2f99f1ccd2ec3f0ad23c48e2ef09bfda4487575e9"
      },
      "image": {
        "version": "0.16.5",
        "recordSha256": "bc084a4b08fac810d1e02b0cdbbb6fca193b254989a8b8dc5cb5f3e009681461"
      },
      "render": {
        "version": "0.6.6",
        "recordSha256": "bc0225ee72836e70dfb552186f97e23c058a24cc12e99e0a7eac986c99dc1ba9"
      },
      "io": {
        "version": "0.11.3",
        "recordSha256": "9b9c53c3dce534e26339d2df50d61655390f8c4c436a7a8eff853eada9d1e8db"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.3",
        "recordSha256": "1a3cbe9d8077f8665597a2b3254eba601886b339f4c18280eefb8e9104cf8728"
      }
    }
  },
  {
    "version": "0.18.0",
    "date": "2026-12-12",
    "suffix": "A",
    "integrationId": "step0-nov04-candidates-20261212",
    "baseCommit": "d241e385d0891bf009aa351289fb2ca503ea091e",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.2",
        "recordSha256": "0b7a6cd2bbae5118414f9d652613080d1b9eee4f175c6d54b9702fe0354348cd"
      },
      "edit": {
        "version": "0.8.2",
        "recordSha256": "33141a8921850862368c77f13683038c5b0986ce0acced4263210a8c11f2b449"
      },
      "image": {
        "version": "0.16.9",
        "recordSha256": "82bc8a6b1b39e142fe1caf72abf88505e51c4c45b92f9f08b3234454beeb7196"
      },
      "render": {
        "version": "0.6.8",
        "recordSha256": "f8b7328d2f1e4eeb75e8fd79bcc4cf4ff5ca0c52aefe7a463064a7b323e16258"
      },
      "io": {
        "version": "0.11.3",
        "recordSha256": "9b9c53c3dce534e26339d2df50d61655390f8c4c436a7a8eff853eada9d1e8db"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.4",
        "recordSha256": "0d74cb43bb7c205c2e4e23f23090651a497786783fd21d3af320e9cb22cd7c23"
      }
    }
  },
  {
    "version": "0.19.0",
    "date": "2026-12-12",
    "suffix": "B",
    "integrationId": "overnight-step1b-3-4-20261212",
    "baseCommit": "bf200bbb99fed58334ef5e8a7fbda788d52bdaa8",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.5.3",
        "recordSha256": "a0a5bcf569e73b400a1529a30b525c985d67750f03d66152b1809b29792841dd"
      },
      "edit": {
        "version": "0.8.3",
        "recordSha256": "8fd7e069eb4e16a407178a5d7e55deb61e77cd341056dbed42b9b3929828f21a"
      },
      "image": {
        "version": "0.17.0",
        "recordSha256": "0bf7d7f4969ae8c390c4e7c8018f88e5fce862b8d1638868a0fbdbd34d5bd00a"
      },
      "render": {
        "version": "0.6.9",
        "recordSha256": "6d4ed035072ede4c6186e3910961f6843ca883c2b9d4b93d02f52a706a127fe5"
      },
      "io": {
        "version": "0.11.3",
        "recordSha256": "9b9c53c3dce534e26339d2df50d61655390f8c4c436a7a8eff853eada9d1e8db"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.4",
        "recordSha256": "0d74cb43bb7c205c2e4e23f23090651a497786783fd21d3af320e9cb22cd7c23"
      }
    }
  },
  {
    "version": "0.20.0",
    "date": "2026-12-13",
    "suffix": "A",
    "integrationId": "overnight-lr-library-fb36-20261213",
    "baseCommit": "6ad8a9a1dff0b6de67ea0b3c70c1b2292f62bd8c",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.6.0",
        "recordSha256": "59c9d56d7e219941e24b0af5e661e3537c92294648e8682cbf8cd9a59eb65fe4"
      },
      "edit": {
        "version": "0.8.3",
        "recordSha256": "8fd7e069eb4e16a407178a5d7e55deb61e77cd341056dbed42b9b3929828f21a"
      },
      "image": {
        "version": "0.17.0",
        "recordSha256": "0bf7d7f4969ae8c390c4e7c8018f88e5fce862b8d1638868a0fbdbd34d5bd00a"
      },
      "render": {
        "version": "0.6.9",
        "recordSha256": "6d4ed035072ede4c6186e3910961f6843ca883c2b9d4b93d02f52a706a127fe5"
      },
      "io": {
        "version": "0.12.0",
        "recordSha256": "4252367ca77e6f46fc2dbadc4254ea75664fdc71d606231dac94226861807d49"
      },
      "web": {
        "version": "0.1.0",
        "recordSha256": "bef30ff1f3d79af781e5ef161271061303c29a1dd9da17c112c1199bdddb1943"
      },
      "windows": {
        "version": "0.4.5",
        "recordSha256": "6a7620a5bf1cf53876943b984c7d8f5d6d66234de82f1173a53dea79720fb921"
      }
    }
  },
  {
    "version": "0.21.0",
    "date": "2026-12-13",
    "suffix": "B",
    "integrationId": "release-v0210-20261213",
    "baseCommit": "ede40c169806e85f3a462d2e12d38cc337ab8ab3",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.7.0",
        "recordSha256": "a3085e10a1287fa651c006cb8949fa6bd3d7db3252f6113d51e4d44bb72147b9"
      },
      "edit": {
        "version": "0.9.0",
        "recordSha256": "cff5691eced55567baee68bd2b036a58d8575f07551372062ea8adfaae32ae0c"
      },
      "image": {
        "version": "0.18.0",
        "recordSha256": "a0c571ebc8705eb7ca074541eec909ec4c7516c2c3cc984497d4fb8d5d02ac1b"
      },
      "render": {
        "version": "0.7.0",
        "recordSha256": "93f6d064b7e1bf431664e2075e6b7a7c8fcf50cabc63883fee446ae43fab90cd"
      },
      "io": {
        "version": "0.13.0",
        "recordSha256": "112297a9eb5a6108298f55616d200bb90db54d86b5a3e38858033675653f7349"
      },
      "web": {
        "version": "0.2.0",
        "recordSha256": "e8e6f1e22a96cb282a6f75d70785a68bf53acaa3786eb74afb81c8cc8db66491"
      },
      "windows": {
        "version": "0.5.0",
        "recordSha256": "e08be1344160c2888637b29854384a22a4e3b576e3f63218c1916dbf1212e5f8"
      }
    }
  },
  {
    "version": "0.22.0",
    "date": "2026-12-15",
    "suffix": "A",
    "integrationId": "release-v0220-20261215",
    "baseCommit": "dc455e5612f0d07a8d4c258f42d9646568f0badb",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.10.0",
        "recordSha256": "831d5f45db66fe78ed196e4ea68a868eaf2a55953fd30f4f2618844c3e3eec0c"
      },
      "image": {
        "version": "0.19.0",
        "recordSha256": "6776c65f4b4df5df4c108fab9ca0ce705d92a4a710ef27f8a8983037404ade62"
      },
      "render": {
        "version": "0.8.0",
        "recordSha256": "d126d85af8e5300ebd3e920e4f9206c9bd412c2007878999b0930ad062a0fb5d"
      },
      "io": {
        "version": "0.14.0",
        "recordSha256": "8b554eb36e2f48fb62457475a703495c83ebb1678fe0aeb5e500109338e34583"
      },
      "web": {
        "version": "0.3.0",
        "recordSha256": "904553ba2dce9a02c37ee45d0faf9c4d5895e63b5e2db64b08c715eadc04a720"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    }
  },
  {
    "version": "0.23.0",
    "date": "2026-12-16",
    "suffix": "A",
    "integrationId": "release-v0230-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.10.0",
        "recordSha256": "831d5f45db66fe78ed196e4ea68a868eaf2a55953fd30f4f2618844c3e3eec0c"
      },
      "image": {
        "version": "0.19.0",
        "recordSha256": "6776c65f4b4df5df4c108fab9ca0ce705d92a4a710ef27f8a8983037404ade62"
      },
      "render": {
        "version": "0.8.0",
        "recordSha256": "d126d85af8e5300ebd3e920e4f9206c9bd412c2007878999b0930ad062a0fb5d"
      },
      "io": {
        "version": "0.14.0",
        "recordSha256": "8b554eb36e2f48fb62457475a703495c83ebb1678fe0aeb5e500109338e34583"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "6af78c586295a4aff96c008c3d870954d56d62f2",
      "8e7a35413dc925c74ccc07bc9025e46bb70f860b",
      "1df736cfd9afae10702ab1e0a7c871707a853d41",
      "619f497f0b584fe9d94be1a4a23f2e4fe08c44f1",
      "32f3568774b9e2b0d14c9dbff7113cc1c7c62a22",
      "f0be35c03056bd4f1d355dd2c7092df3883b1a5c"
    ]
  },
  {
    "version": "0.24.0",
    "date": "2026-12-16",
    "suffix": "B",
    "integrationId": "release-v0240-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.19.0",
        "recordSha256": "6776c65f4b4df5df4c108fab9ca0ce705d92a4a710ef27f8a8983037404ade62"
      },
      "render": {
        "version": "0.8.0",
        "recordSha256": "d126d85af8e5300ebd3e920e4f9206c9bd412c2007878999b0930ad062a0fb5d"
      },
      "io": {
        "version": "0.14.0",
        "recordSha256": "8b554eb36e2f48fb62457475a703495c83ebb1678fe0aeb5e500109338e34583"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "9b6b1c08dd632e08fb1f8d3fcf663cd48c7e25e0"
    ]
  },
  {
    "version": "0.25.0",
    "date": "2026-12-16",
    "suffix": "C",
    "integrationId": "release-v0250-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.20.0",
        "recordSha256": "5a0c8e3edce5f290ced69d9958c07d257535e2bc609922b078fddf42e21cfc65"
      },
      "render": {
        "version": "0.8.0",
        "recordSha256": "d126d85af8e5300ebd3e920e4f9206c9bd412c2007878999b0930ad062a0fb5d"
      },
      "io": {
        "version": "0.14.0",
        "recordSha256": "8b554eb36e2f48fb62457475a703495c83ebb1678fe0aeb5e500109338e34583"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "6f2e6141351593ffcdcf0c3ac599d6d7ef91165a",
      "61b4a3e2b77708e261c9661f79f87ef476ad4563",
      "c94a3a17e18380612f12c15c7689792f76fa8955"
    ]
  },
  {
    "version": "0.26.0",
    "date": "2026-12-16",
    "suffix": "D",
    "integrationId": "release-v0260-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.20.0",
        "recordSha256": "5a0c8e3edce5f290ced69d9958c07d257535e2bc609922b078fddf42e21cfc65"
      },
      "render": {
        "version": "0.9.0",
        "recordSha256": "1cda57adbfed47ebe33057bdd8c6e5e04151f1a6adee767e0bb33cb2967f6cb6"
      },
      "io": {
        "version": "0.14.0",
        "recordSha256": "8b554eb36e2f48fb62457475a703495c83ebb1678fe0aeb5e500109338e34583"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "6f2e6141351593ffcdcf0c3ac599d6d7ef91165a",
      "c94a3a17e18380612f12c15c7689792f76fa8955"
    ]
  },
  {
    "version": "0.27.0",
    "date": "2026-12-16",
    "suffix": "E",
    "integrationId": "release-v0270-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.8.0",
        "recordSha256": "bae191363ca3c98a3bb012effb5550ca825cb9f97f08ed19e466ba9069e9cc57"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.20.0",
        "recordSha256": "5a0c8e3edce5f290ced69d9958c07d257535e2bc609922b078fddf42e21cfc65"
      },
      "render": {
        "version": "0.9.0",
        "recordSha256": "1cda57adbfed47ebe33057bdd8c6e5e04151f1a6adee767e0bb33cb2967f6cb6"
      },
      "io": {
        "version": "0.15.0",
        "recordSha256": "a63d5f2681c87dbb502836255152e4ad75b5bf54fdaf4a9691ae61d509279f90"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "e9afb1281010348d0b30d3c95b2160effc578c2a"
    ]
  },
  {
    "version": "0.28.0",
    "date": "2026-12-16",
    "suffix": "F",
    "integrationId": "release-v0280-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.9.1",
        "recordSha256": "c1094fe4fce4e6a65585b49fb2d855b2df0d30bd6c4630140fd325e41bcd6cc2"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.20.0",
        "recordSha256": "5a0c8e3edce5f290ced69d9958c07d257535e2bc609922b078fddf42e21cfc65"
      },
      "render": {
        "version": "0.9.0",
        "recordSha256": "1cda57adbfed47ebe33057bdd8c6e5e04151f1a6adee767e0bb33cb2967f6cb6"
      },
      "io": {
        "version": "0.15.0",
        "recordSha256": "a63d5f2681c87dbb502836255152e4ad75b5bf54fdaf4a9691ae61d509279f90"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.6.0",
        "recordSha256": "6e9f87bf20aa120fc2d0894361f5cad648f56fab4a6dd81e6e8a2050e104dd41"
      }
    },
    "appliedCommits": [
      "df4804e8cd0da4f69204fce324a14426ccc64a31",
      "89858b32c981b888d12781af69a40db5f1255aed"
    ]
  },
  {
    "version": "0.29.0",
    "date": "2026-12-16",
    "suffix": "G",
    "integrationId": "release-v0290-20261216",
    "baseCommit": "483802376fe2285af76f1b69e3af56f0650eb405",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.9.1",
        "recordSha256": "c1094fe4fce4e6a65585b49fb2d855b2df0d30bd6c4630140fd325e41bcd6cc2"
      },
      "edit": {
        "version": "0.11.0",
        "recordSha256": "1c8e6200b5a61425f67a0d03f631075948a04a6103184215f1b233fd6bf20633"
      },
      "image": {
        "version": "0.20.0",
        "recordSha256": "5a0c8e3edce5f290ced69d9958c07d257535e2bc609922b078fddf42e21cfc65"
      },
      "render": {
        "version": "0.9.0",
        "recordSha256": "1cda57adbfed47ebe33057bdd8c6e5e04151f1a6adee767e0bb33cb2967f6cb6"
      },
      "io": {
        "version": "0.15.0",
        "recordSha256": "a63d5f2681c87dbb502836255152e4ad75b5bf54fdaf4a9691ae61d509279f90"
      },
      "web": {
        "version": "0.4.0",
        "recordSha256": "84ef2482317bfe80ac80b50c36da5cc390c679e4ca4c7c2e6d7851495f182db0"
      },
      "windows": {
        "version": "0.7.0",
        "recordSha256": "e329c0b5660881135181af91277d3df5670db8a8b48cc89b469c47bea9160896"
      }
    },
    "appliedCommits": [
      "cfd922f5a17ae4e860d81126e71e44ceedae496b",
      "e8ecd79d352bdeea0eb52a27fe4cccd65a78e8fe"
    ]
  },
  {
    "version": "0.30.0",
    "date": "2026-12-16",
    "suffix": "H",
    "integrationId": "release-v0300-20261216",
    "baseCommit": "1f2b17297d5d0d519be59d2cbc7d54351c7b6b5b",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.9.2",
        "recordSha256": "5b52cc08be061d3ae6827ae064161fd116f79f84f5bbdc178425a3ea113ec45c"
      },
      "edit": {
        "version": "0.11.1",
        "recordSha256": "69be60b8023e84eed1edb035adea6643ac910b1598b7fbfc9608bcc55faad585"
      },
      "image": {
        "version": "0.20.1",
        "recordSha256": "704227e11e66a1d7cbc31e7d925483edf52944c5e2f51d052f1196f34e613a3b"
      },
      "render": {
        "version": "0.9.2",
        "recordSha256": "223ccd28249c8acafbcf3bc6ca7bb39b9d3f262cf4f1e884a54ebc1f1f7d045f"
      },
      "io": {
        "version": "0.15.1",
        "recordSha256": "17e43ae4d2fac3fbc0a02341fe12ae1d6c3db639790a36432004b871be6d5ef9"
      },
      "web": {
        "version": "0.4.1",
        "recordSha256": "a6aa0223e3764a4a7531eb8a3d64cc1f3c74f9d8d1fc19deefdf00b7c0eb0b50"
      },
      "windows": {
        "version": "0.7.1",
        "recordSha256": "08e78d68c090cc9012aebd23e7287824e862b63b80957b95cb5ce423ffd71b6b"
      }
    },
    "appliedCommits": [
      "eb2aac26d4ace2c613368306b82153a736b0d26f",
      "f43c4c2aec2be0ce11c3be5139986add9ef391e4",
      "d07c0fe615aa0d8f6d4a4e35a9f8a78f5aee7474",
      "69d8ac082efb7f344800279fb7d62c934fbe919d"
    ]
  },
  {
    "version": "0.31.0",
    "date": "2026-12-19",
    "suffix": "A",
    "integrationId": "release-v0310-20261219",
    "baseCommit": "bb62d13779b7c988ed9b21324d91d08824f29041",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.9.2",
        "recordSha256": "5b52cc08be061d3ae6827ae064161fd116f79f84f5bbdc178425a3ea113ec45c"
      },
      "edit": {
        "version": "0.11.1",
        "recordSha256": "69be60b8023e84eed1edb035adea6643ac910b1598b7fbfc9608bcc55faad585"
      },
      "image": {
        "version": "0.21.0",
        "recordSha256": "81f347fee2e0021e1e2dc3db34139c82a3c9086da09a77e35ccdf7ae5e71de37"
      },
      "render": {
        "version": "0.9.2",
        "recordSha256": "223ccd28249c8acafbcf3bc6ca7bb39b9d3f262cf4f1e884a54ebc1f1f7d045f"
      },
      "io": {
        "version": "0.16.0",
        "recordSha256": "4870e7952638ac536d88142873cf3506971297611801234e8f7ea2770bffa184"
      },
      "web": {
        "version": "0.5.0",
        "recordSha256": "cb9315e995f7864ea40db03cef6111bed1ca54b3c5f797a4d90ec90be54e3043"
      },
      "windows": {
        "version": "0.7.1",
        "recordSha256": "08e78d68c090cc9012aebd23e7287824e862b63b80957b95cb5ce423ffd71b6b"
      }
    },
    "appliedCommits": [
      "9ba54bfcff5f3793679d6ffee4641963e9c520bb",
      "b2bb4551426644f4e502697bf1eccc8c1ce3f740",
      "b5cd365ffe8a50e00552304d88ea164e84affe7c",
      "4f71936bb8c09e732ad237f6e67255e58c12d251",
      "7b09e2f9dd612a8d2f374fc767a8db83ef2a7536",
      "2ab4d5cbbc003e9295442ecd97f8b524518c0365"
    ]
  },
  {
    "version": "0.32.0",
    "date": "2026-12-19",
    "suffix": "B",
    "integrationId": "release-v0320-20261219",
    "baseCommit": "759c44617bd4bb41cac451c652da13ddb2438794",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.10.0",
        "recordSha256": "3c2d2d8899c33b9971a9a308a82c3420cfde35475afd80575abd318e94c80f04"
      },
      "edit": {
        "version": "0.12.0",
        "recordSha256": "625a754a4cb926bf928bca4159a69def080e35a76861d2ba20ed1fb4fb03a01f"
      },
      "image": {
        "version": "0.21.0",
        "recordSha256": "81f347fee2e0021e1e2dc3db34139c82a3c9086da09a77e35ccdf7ae5e71de37"
      },
      "render": {
        "version": "0.9.2",
        "recordSha256": "223ccd28249c8acafbcf3bc6ca7bb39b9d3f262cf4f1e884a54ebc1f1f7d045f"
      },
      "io": {
        "version": "0.16.0",
        "recordSha256": "4870e7952638ac536d88142873cf3506971297611801234e8f7ea2770bffa184"
      },
      "web": {
        "version": "0.5.0",
        "recordSha256": "cb9315e995f7864ea40db03cef6111bed1ca54b3c5f797a4d90ec90be54e3043"
      },
      "windows": {
        "version": "0.7.1",
        "recordSha256": "08e78d68c090cc9012aebd23e7287824e862b63b80957b95cb5ce423ffd71b6b"
      }
    },
    "appliedCommits": [
      "94d7af541c19936ffa972c2ea8cf12eefb72f764",
      "56bd160c27c18093e1e7a4196e86271b794e8dbd",
      "2ab4d5cbbc003e9295442ecd97f8b524518c0365",
      "9b4d491ed171073955ce8cba9e5560ef90e4e193"
    ]
  },
  {
    "version": "0.33.0",
    "date": "2026-12-19",
    "suffix": "C",
    "integrationId": "release-v0330-20261219",
    "baseCommit": "1fd17bf7ddbc2b2ad4692a772a9800486d719cef",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.10.0",
        "recordSha256": "3c2d2d8899c33b9971a9a308a82c3420cfde35475afd80575abd318e94c80f04"
      },
      "edit": {
        "version": "0.12.0",
        "recordSha256": "625a754a4cb926bf928bca4159a69def080e35a76861d2ba20ed1fb4fb03a01f"
      },
      "image": {
        "version": "0.21.0",
        "recordSha256": "81f347fee2e0021e1e2dc3db34139c82a3c9086da09a77e35ccdf7ae5e71de37"
      },
      "render": {
        "version": "0.10.0",
        "recordSha256": "001944144934e6b8a2f82ea938be60f8adb1d448da1633800b667203930e3373"
      },
      "io": {
        "version": "0.16.0",
        "recordSha256": "4870e7952638ac536d88142873cf3506971297611801234e8f7ea2770bffa184"
      },
      "web": {
        "version": "0.5.0",
        "recordSha256": "cb9315e995f7864ea40db03cef6111bed1ca54b3c5f797a4d90ec90be54e3043"
      },
      "windows": {
        "version": "0.8.0",
        "recordSha256": "88e48820bc0243c26bd06ad63a89cbda5f0268e8d3fe524f3147b09e934d22ec"
      }
    },
    "appliedCommits": [
      "ef4b9816e1dfd47d9243e01ef644b3865e6c867e",
      "9b4d491ed171073955ce8cba9e5560ef90e4e193"
    ]
  },
  {
    "version": "0.34.0",
    "date": "2026-12-20",
    "suffix": "A",
    "integrationId": "v0340-multilingual-20261220",
    "baseCommit": "e32f547bbd0cf8c42f6247b8433d754010c99c2b",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.11.0",
        "recordSha256": "a3bbf03ffa0e5a7f707ccf6067e8dd02ae01cbd3beca5821dd3b0445ea249bcf"
      },
      "edit": {
        "version": "0.12.1",
        "recordSha256": "295ed23cc9cc8076f210bf620879e2d0475543347cef62613e122fa7bab67f53"
      },
      "image": {
        "version": "0.21.1",
        "recordSha256": "6936ae0915d99ed3853e2b511946bd858162a0f6c242b3450ae9c95a92a96318"
      },
      "render": {
        "version": "0.10.1",
        "recordSha256": "b4fb346b8a069976f9acc83010b17e55ed2c29341195b5b5483e0dc4e8b73061"
      },
      "io": {
        "version": "0.16.1",
        "recordSha256": "23b6b40780fdbb65edd08d85c7701407e22760054bb557e316bdb91ec2a6accd"
      },
      "web": {
        "version": "0.6.0",
        "recordSha256": "4cfffe9e2b8a0adae5b3ee5830a1d89695521809bc87d93eec4959b804f33d24"
      },
      "windows": {
        "version": "0.9.0",
        "recordSha256": "c19527ef58458422755a5732128b3c1ab66b48d552cc2d49337f0a61ff35deaa"
      }
    }
  },
  {
    "version": "0.35.0",
    "date": "2026-12-20",
    "suffix": "B",
    "integrationId": "step66-70-v0350",
    "baseCommit": "a801756a8d846b59f26a429e28ff08d7c0fda1f6",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.12.0",
        "recordSha256": "95cdc8c8091e23300b5a0cdf26d49d2848c448435b12481c4df9ecebd2b21f81"
      },
      "edit": {
        "version": "0.12.1",
        "recordSha256": "295ed23cc9cc8076f210bf620879e2d0475543347cef62613e122fa7bab67f53"
      },
      "image": {
        "version": "0.22.0",
        "recordSha256": "31ffa1d162ccda5991c0962a54224e22544c8589289a70adc1734963c0333428"
      },
      "render": {
        "version": "0.11.0",
        "recordSha256": "eea9394ad945a9e9751d63edb60110331c4a9c3f30e09f977a7a1fbae558b3ec"
      },
      "io": {
        "version": "0.17.0",
        "recordSha256": "c84e18e83dcda2c8c9274a24282cc436d3aa2ccc8a9d81291be93beafd4bc6f6"
      },
      "web": {
        "version": "0.7.0",
        "recordSha256": "a2c64557beed1313e4b7ca4a560de2f2de90a48cf3fb7955a61124e5cd92d778"
      },
      "windows": {
        "version": "0.10.0",
        "recordSha256": "bacdaa12e89124ae4605be48e45a629133ddcbeff00c325d565546499647170e"
      }
    }
  },
  {
    "version": "0.36.0",
    "date": "2026-12-22",
    "suffix": "A",
    "integrationId": "step57-49-v0360",
    "baseCommit": "7f0441eafe09d6d92704bd7b482412b01761c568",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.13.0",
        "recordSha256": "1e76a7cda84441d6f0532573972654edcee1c819ba1411c8f37dd522bf6497a3"
      },
      "edit": {
        "version": "0.12.1",
        "recordSha256": "295ed23cc9cc8076f210bf620879e2d0475543347cef62613e122fa7bab67f53"
      },
      "image": {
        "version": "0.23.0",
        "recordSha256": "3b513db7978d54635dba0ef6a0625e72469194b94b36cc053307c0451dffb420"
      },
      "render": {
        "version": "0.12.0",
        "recordSha256": "5ba92a6888218dda000af5f93613aa08ff6d257a1bbdac61f892f5a510d4228f"
      },
      "io": {
        "version": "0.18.0",
        "recordSha256": "daf50598860db70893042c85d1054a6686476b53952f4e83063aebce054f457f"
      },
      "web": {
        "version": "0.8.0",
        "recordSha256": "384394207f425ae1258b80f44500e0c2f021e1197a004f097c35174ce171f2b0"
      },
      "windows": {
        "version": "0.11.0",
        "recordSha256": "80621f578facf517bf3ff2fe45d694f26cf9a870f4f1451d7fccc8db34ef37cc"
      }
    }
  },
  {
    "version": "0.37.0",
    "date": "2026-12-23",
    "suffix": "A",
    "integrationId": "step49-complete-v0370",
    "baseCommit": "f7179952bd2a9d1e9dfd6589fc5fac77157f2ce0",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.14.0",
        "recordSha256": "087143767b0d52b8e68fc92b1419e8b888ae74389dee7943c9da8d050c698360"
      },
      "edit": {
        "version": "0.12.1",
        "recordSha256": "295ed23cc9cc8076f210bf620879e2d0475543347cef62613e122fa7bab67f53"
      },
      "image": {
        "version": "0.24.0",
        "recordSha256": "faf2ab88612ecd8c57b5c268f4f853aa8d8d98340c740f1eda634bd2ddb44f26"
      },
      "render": {
        "version": "0.13.0",
        "recordSha256": "f9130e47fd13dc0a623054f530cca4181c381876cedb8705700b42f5911acb9d"
      },
      "io": {
        "version": "0.19.0",
        "recordSha256": "de2182fde560bcf7222809796c263b839753a6277f9c4ee53fe377c242f55064"
      },
      "web": {
        "version": "0.9.0",
        "recordSha256": "950f93a08a3a0797782f90ffba4b854934b8a8db4e6a39c54c4f0f0028ef4d88"
      },
      "windows": {
        "version": "0.12.0",
        "recordSha256": "3b65a47cba93ddcc032d7faff7c8b6e5f10fb589fa9da3b913829db6c6285542"
      }
    }
  },
  {
    "version": "0.38.0",
    "date": "2026-12-24",
    "suffix": "A",
    "integrationId": "step72-cold-raw-engine-v0380",
    "baseCommit": "89e9a7db307a04a1587c41e490e0ea923d2b5f2f",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.15.0",
        "recordSha256": "ac1416d15a57b5fac57dde2c24768a8c149e7a7484ef7111b039174fa57c6e86"
      },
      "edit": {
        "version": "0.12.1",
        "recordSha256": "295ed23cc9cc8076f210bf620879e2d0475543347cef62613e122fa7bab67f53"
      },
      "image": {
        "version": "0.25.0",
        "recordSha256": "884d38a6cee7b6434cf6f0f9dbc4db50c1b91eef5228c17c3e2fffd23e9d3368"
      },
      "render": {
        "version": "0.14.0",
        "recordSha256": "f70a1d21f243c7cc5046158ad3565815ca6fe0b0fd545395137f957ae5b350c7"
      },
      "io": {
        "version": "0.20.0",
        "recordSha256": "ec25d0e9b89babf02a75cecb00ec7dca61752f59c0ff5ef42ec5dc2f437ee20d"
      },
      "web": {
        "version": "0.10.0",
        "recordSha256": "1285a710812dc270b0dc27b50c0e96c2b3b519800e48ea4cad32bcfe3573c9e1"
      },
      "windows": {
        "version": "0.13.0",
        "recordSha256": "1ea4ba37ed135b00b51e14f5961f3804fb5a10ed694d6c729257e866e6341b5d"
      }
    }
  },
  {
    "version": "0.39.0",
    "date": "2026-12-24",
    "suffix": "B",
    "integrationId": "step46-47-ai-ctrlk-v0390",
    "baseCommit": "27ecd9aad21c98a423474f74da551f36757374ed",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.16.0",
        "recordSha256": "78104792e6c7b37fcc8f55a82286736a5df3a1f085bafe6c2ecdd8fceb315b5e"
      },
      "edit": {
        "version": "0.13.0",
        "recordSha256": "08c256c38bd7c7c0a6653d329134e42b04c9663aea11f11df5e1177fc8f9e89f"
      },
      "image": {
        "version": "0.26.0",
        "recordSha256": "6945747bd5d5a32863fa65ee71215ba717091f55fee0a73e6a68277440cd6213"
      },
      "render": {
        "version": "0.15.0",
        "recordSha256": "199258973169646c38b8fed136489a29fdbd34f0f16a0eec97342cbe2e027da9"
      },
      "io": {
        "version": "0.21.0",
        "recordSha256": "653ac74636507dd9152d181b033927c195e4cbbcc2bd0691a03fcbf21216183b"
      },
      "web": {
        "version": "0.11.0",
        "recordSha256": "6cffdda45fe874bcd5d9bc54de67a487238b0d2e6002417faf116b11589d449d"
      },
      "windows": {
        "version": "0.14.0",
        "recordSha256": "665a17b91afa569147cabc9abeb9de8c548a2926db1d2185fd28783411e74311"
      }
    }
  },
  {
    "version": "0.40.0",
    "date": "2026-12-24",
    "suffix": "C",
    "integrationId": "v0400-demo-prefit-fitres-window",
    "baseCommit": "97643383826d0d1ec042ee111c7e95739acc43bd",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.17.0",
        "recordSha256": "a92a735ec4ef53d6a47f53e5d0690b6194aab6586572bc6498e6ace84a0ab8b8"
      },
      "edit": {
        "version": "0.13.0",
        "recordSha256": "08c256c38bd7c7c0a6653d329134e42b04c9663aea11f11df5e1177fc8f9e89f"
      },
      "image": {
        "version": "0.26.0",
        "recordSha256": "6945747bd5d5a32863fa65ee71215ba717091f55fee0a73e6a68277440cd6213"
      },
      "render": {
        "version": "0.16.0",
        "recordSha256": "413124c0d71c5799cbb3d5a8f106ed625d591c2ea51759f2dd99832f78f70fe0"
      },
      "io": {
        "version": "0.22.0",
        "recordSha256": "0c752b741f76132e173ae3c518eebe4547fb79a4539ea3e09c021d67b7b93c14"
      },
      "web": {
        "version": "0.12.0",
        "recordSha256": "125d2775a99527e86bf8c29bdfc9e2691590c040b6d36af4ec64e352ca9f27bf"
      },
      "windows": {
        "version": "0.15.0",
        "recordSha256": "7b4bb44db47996a1e8dd13a6b9f974522cfa956dbed97c28ca41df33b804a2ae"
      }
    }
  },
  {
    "version": "0.40.1",
    "date": "2026-12-25",
    "suffix": "A",
    "integrationId": "v0401-ai-ainr-dng-desktop-fixes",
    "baseCommit": "0add3ded07ebbcb1d12c49c10722de59f1004e71",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.17.1",
        "recordSha256": "af1aa6101c37c941dd18b071036119882d17be3102e6049df81deff1188b264b"
      },
      "edit": {
        "version": "0.13.1",
        "recordSha256": "273292d2d935424c47ad3ef20fc6f3f0debac34437daf36bbd5d79747fd836d8"
      },
      "image": {
        "version": "0.26.1",
        "recordSha256": "53ea0aa85a8f9a659150a0c302ce27c35cec45c3c8b1056bc097cd17959d0cd5"
      },
      "render": {
        "version": "0.16.1",
        "recordSha256": "ac71aa5b558659fefa9188faca86cac14df5779b0e2a02fe3533b34b50d408c3"
      },
      "io": {
        "version": "0.22.1",
        "recordSha256": "0bd833bd7108ffa5573f28b20c826680b983bd04b37bcd8f5bd20506c0266e2d"
      },
      "web": {
        "version": "0.12.1",
        "recordSha256": "342e7c0c6a23d321f4b8b714fc87675373c5304a3a3b8b8d77e0ca89d310e415"
      },
      "windows": {
        "version": "0.15.1",
        "recordSha256": "973c18dfb034e640f90c9b4ae89327ffab4fee8c249c15532ab5708e31e0bd50"
      }
    }
  },
  {
    "version": "0.41.0",
    "date": "2026-12-25",
    "suffix": "B",
    "integrationId": "v0410-demo-hub-tutorials-cpu-export-quota",
    "baseCommit": "963ab5d385d190f25d7a8012cd8c1675ad13586d",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.18.0",
        "recordSha256": "501cce555252babfa9d4306ae953364a46a8bfddec98d046c6a383ac0e1d7262"
      },
      "edit": {
        "version": "0.13.2",
        "recordSha256": "ea4b050e9d3ca4ae0072c89e0aca3b2202ff1ed5d96416632770e218462c88c3"
      },
      "image": {
        "version": "0.27.0",
        "recordSha256": "17c0c1bfcf201194291ab7c4197dc53b7b27eb7a943254f7a5b74faa52a5e23a"
      },
      "render": {
        "version": "0.17.0",
        "recordSha256": "10b2ea8319407363ab3b8ae8ac830ea597cddb119bf78ee33e062aaccf37c9ce"
      },
      "io": {
        "version": "0.23.0",
        "recordSha256": "f7b4323adca34dd44f75b0ec2924b744885050f90ef57484e12e65372a670d02"
      },
      "web": {
        "version": "0.13.0",
        "recordSha256": "41312735360d94844cbfac6d87c0389518ec1c568d17e8178902f8ce5dbbc362"
      },
      "windows": {
        "version": "0.16.0",
        "recordSha256": "d63b2b51a9e249173f69e0d0c4c912e661b000e9edb138084c9fceb5576f56ab"
      }
    }
  },
  {
    "version": "0.42.0",
    "date": "2026-12-26",
    "suffix": "A",
    "integrationId": "track1-2-3-v0420",
    "baseCommit": "01887aa89489169b0a1b6bf4568362b0f9a9f1ad",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.19.0",
        "recordSha256": "82ec8cdb81f8653d5b0708a46c7a237a7a0a5b562ed375059db87ffd00e8f471"
      },
      "edit": {
        "version": "0.13.2",
        "recordSha256": "ea4b050e9d3ca4ae0072c89e0aca3b2202ff1ed5d96416632770e218462c88c3"
      },
      "image": {
        "version": "0.28.0",
        "recordSha256": "c9c74cd6fc898f644e9403147ba2517d674d1c7f11bf78237ef516911dddec31"
      },
      "render": {
        "version": "0.18.0",
        "recordSha256": "cc0df3e6ed77b006ff6640ec1678f41183e2580bd3249fa6a82f8cd6aaa563f8"
      },
      "io": {
        "version": "0.24.0",
        "recordSha256": "1455857adde584d727920fd6f101659ed439f1de9370e68eb6ed27879d5aae76"
      },
      "web": {
        "version": "0.14.0",
        "recordSha256": "1606c802a9d49b90f28cb0f0861cfc473b3ef89302c4e69074ea8390af903dd4"
      },
      "windows": {
        "version": "0.17.0",
        "recordSha256": "ba3817a9bf300d2bfdc9892d1f36a58d9f7e14f3d3354765a9a4ae0dc0926b5f"
      }
    }
  },
  {
    "version": "0.42.1",
    "date": "2026-12-28",
    "suffix": "A",
    "integrationId": "grand-opt-v0421",
    "baseCommit": "0659a5ea3f76bd7aa08f343b84afb194acaf05d1",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.19.1",
        "recordSha256": "cc24f31eff251cdd93bcb5bf6d4029a0bd52e28887abba4f6edb1d6087673719"
      },
      "edit": {
        "version": "0.13.2",
        "recordSha256": "ea4b050e9d3ca4ae0072c89e0aca3b2202ff1ed5d96416632770e218462c88c3"
      },
      "image": {
        "version": "0.28.1",
        "recordSha256": "54b3f9f49c961e452be170c2daaf49dfbbb2b19dee99bce47ab68e09bf7a7a9f"
      },
      "render": {
        "version": "0.18.1",
        "recordSha256": "0fd85eda87749130d9470833977d38cdc34ee807b8d0cddc673dfa111b04afbb"
      },
      "io": {
        "version": "0.24.1",
        "recordSha256": "65bc77781de2fc5efdb27e757114819a158b5169058b5dd48307046208dc6ca5"
      },
      "web": {
        "version": "0.14.1",
        "recordSha256": "96f3c0c26602f183635edb583a2fd4d3be42b9b7ee885cf64bda5b26f6a87505"
      },
      "windows": {
        "version": "0.17.1",
        "recordSha256": "09d6516e2600b846d2788d38b8f7f169fccbd66060fe8c579a1bfcc4377ecd5e"
      }
    }
  },
  {
    "version": "0.42.2",
    "date": "2026-12-28",
    "suffix": "B",
    "integrationId": "opt-bugfix-v0422",
    "baseCommit": "78af6b390e5a91db71530abe4d7bd522a5acb768",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.19.2",
        "recordSha256": "b1903c686e916a2c64cdcfb90cf6ebc9d0c604b2c5c30375feb091f04166c872"
      },
      "edit": {
        "version": "0.13.2",
        "recordSha256": "ea4b050e9d3ca4ae0072c89e0aca3b2202ff1ed5d96416632770e218462c88c3"
      },
      "image": {
        "version": "0.28.2",
        "recordSha256": "8b59f4cc3602e84c78668dabd0c728e6da7f46178184ec242bb283d0ad5af0c4"
      },
      "render": {
        "version": "0.18.2",
        "recordSha256": "62d0b7f16ab1b7276a0aec3f66533f846276661a6d4294f5a53df5c159ae2eaf"
      },
      "io": {
        "version": "0.24.2",
        "recordSha256": "53cc7a541cfb2bf31f39b5452fdecb810d88b7bd3aa5fbaf301ec063588bb26b"
      },
      "web": {
        "version": "0.14.2",
        "recordSha256": "6d32973add0b49e8eed51695eb7ffab48cc76792f5a8dcc66d48c44eaa66488c"
      },
      "windows": {
        "version": "0.17.2",
        "recordSha256": "330256f5bbbb64edfd9270354562a5e7a49eb5e6291b81490af07c36038d67e4"
      }
    }
  },
  {
    "version": "0.43.0",
    "date": "2026-12-29",
    "suffix": "A",
    "integrationId": "drag-and-snap-v0430",
    "baseCommit": "58ca19d385371892e6f4ad23ace557458ba45c3a",
    "bump": "minor",
    "components": {
      "ui": {
        "version": "0.20.0",
        "recordSha256": "882e6f8d89c5d7eb2051eb2cb01f009fa5ebdce6dd4247caed0c25ff3afc16e3"
      },
      "edit": {
        "version": "0.14.0",
        "recordSha256": "4cc44c7559da4430e41502261c0fc8d12b86bc5ebf7d2e520e3141d345e878c2"
      },
      "image": {
        "version": "0.29.0",
        "recordSha256": "639e361a2c580eb1063347311d3446e6b32045973283986ca4ed880e4b22fb08"
      },
      "render": {
        "version": "0.19.0",
        "recordSha256": "6f1072fb52948ebc826e00a33cbb0ba37f3b2e8d0b403708fcd447eee289f70a"
      },
      "io": {
        "version": "0.24.3",
        "recordSha256": "3a7fbdfb3719574e713dd8c6077aad40fe266fdb51bd99bff04cd7ed7b3607ef"
      },
      "web": {
        "version": "0.15.0",
        "recordSha256": "84aaeffdf15a4fc4f5d6031a6f98f636b4f0f4012c02b672e2063f4a721395c5"
      },
      "windows": {
        "version": "0.18.0",
        "recordSha256": "9b50aef12271496f88b7684b2bf515f500fd9392ea0902ad24695b3e91900aab"
      }
    }
  },
  {
    "version": "0.43.1",
    "date": "2026-12-29",
    "suffix": "B",
    "integrationId": "scope-polish-fast-hist-v0431",
    "baseCommit": "afa4e9be3f6870cec816b1c7ec034c02ab30871c",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.20.1",
        "recordSha256": "07c71919b637fbc5f354405c80468b12d65bf9f7acdaadc233b247e08385d80a"
      },
      "edit": {
        "version": "0.14.1",
        "recordSha256": "e9154a6d21fa3c914fe49ede704156a14a0bfafe828462c8a7a272a985e63e93"
      },
      "image": {
        "version": "0.29.1",
        "recordSha256": "55deb42cbb735501b6f5a7aec808748345bbd793200a1f5cc7a8109677e48292"
      },
      "render": {
        "version": "0.19.1",
        "recordSha256": "3b063701414a25cbd7930168d5e9a18ddffe48a8670cf2a34be1253062c7441c"
      },
      "io": {
        "version": "0.24.3",
        "recordSha256": "3a7fbdfb3719574e713dd8c6077aad40fe266fdb51bd99bff04cd7ed7b3607ef"
      },
      "web": {
        "version": "0.15.1",
        "recordSha256": "5c8bdd9a3a54e5df2768f819f5870b21c102266059b37efdb1532f2d78ff6ddb"
      },
      "windows": {
        "version": "0.18.1",
        "recordSha256": "ce88025fbc2aa426bb7f8d077ee7d167fb47ee600878174d9746b29379c34f8d"
      }
    }
  },
  {
    "version": "0.43.2",
    "date": "2026-12-30",
    "suffix": "A",
    "integrationId": "vectorscope-wheel-desktop-v0432",
    "baseCommit": "bdfdeb5f8c61ec070ecef375060abde2bc677313",
    "bump": "patch",
    "components": {
      "ui": {
        "version": "0.20.2",
        "recordSha256": "de267b653544177ff1d7f69e2a1fe9168bd46fb82f7840fe9260f5ef01d3673b"
      },
      "edit": {
        "version": "0.14.2",
        "recordSha256": "38e85727fd105fd6762f35158b40d2f98953d1fe57601086c3dfb00a98ba8a6b"
      },
      "image": {
        "version": "0.29.2",
        "recordSha256": "613a6743fa98d4e3cf245de455587dd73cdbe36b3d2f7a0abef8f6448b5ef700"
      },
      "render": {
        "version": "0.19.2",
        "recordSha256": "e99fb963966c1cba40be62f455d4310e2102820fdf6de0fa707511a97b9eb8b0"
      },
      "io": {
        "version": "0.24.3",
        "recordSha256": "3a7fbdfb3719574e713dd8c6077aad40fe266fdb51bd99bff04cd7ed7b3607ef"
      },
      "web": {
        "version": "0.15.2",
        "recordSha256": "8dc82e16c323b77f08f687d186b3eed0f1171f3c9131f8d282c24e7cdf4092c0"
      },
      "windows": {
        "version": "0.18.2",
        "recordSha256": "0365c65edcce217b84fc4d973c9f580460e3a4ebaf478fc43a851094b992ba7c"
      }
    }
  }
].map(Object.freeze));
  const current = releases.at(-1) || null;
  const label = current ? `v${current.version}: ${current.date}-${current.suffix}` : '';
  const components = current?.components || null;
  const value = Object.freeze({releases, current, label, components});
  if (typeof module === 'object' && module.exports) module.exports = value;
  else root.PhotoProductVersion = value;
})(globalThis);
