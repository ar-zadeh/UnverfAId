#!/bin/bash
# usage: tools/calib.sh <view> [--set "loc=..;look=..;lens=.."]   -> previews/_calib/<view>_proxy.png and <view>_blend.png / _sbs.png
V=$1; shift
mkdir -p G:/AIagainstHumanity/room_build/v4/previews/_calib
"/c/Program Files/Blender Foundation/Blender 5.2/blender.exe" --background --factory-startup --python G:/AIagainstHumanity/room_build/v4/tools/proxy_layout.py -- --cam $V --out G:/AIagainstHumanity/room_build/v4/previews/_calib/${V}_proxy.png "$@" > /dev/null 2>&1
python -I G:/AIagainstHumanity/room_build/v4/tools/sbs.py --render G:/AIagainstHumanity/room_build/v4/previews/_calib/${V}_proxy.png --ref $V --mode blend --gamma 0.8 --gain 1.0 --height 700 --out G:/AIagainstHumanity/room_build/v4/previews/_calib/${V}_blend.png
