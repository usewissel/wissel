#!/bin/sh
# Builds the ffmpeg the host runs to put the streams of a download together and write into the result the tags and the
# cover a plugin gives, from a release of ffmpeg.org pinned by its SHA-256: a build under the LGPL that only remuxes
# local files, with no network, no encoders and no decoders but those a container cannot be written correctly without:
# AAC's, for an AAC stream's sample rate and channels, and VP9's, for the bit depth and chroma subsampling MP4 records
# of VP9 (ADR-0023). It goes to vendor/ffmpeg/<platform>-<arch>/, where the app looks for it in development and
# electron-builder takes it from, with the LGPL and BUILD.txt, which names the release and the flags it was built with.
# A build whose BUILD.txt matches is kept as it is.

set -eu

VERSION=9.1
SHA256=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433

FLAGS="
  --disable-everything
  --disable-autodetect
  --disable-network
  --disable-asm
  --disable-doc
  --disable-debug
  --disable-programs
  --disable-avdevice
  --disable-swscale
  --disable-swresample
  --enable-ffmpeg
  --enable-pthreads
  --enable-protocol=file,pipe
  --enable-demuxer=mpegts,mov,matroska,aac,mp3,ac3,eac3,image2
  --enable-muxer=mp4,ipod,mov,matroska,webm,mpegts,mp3
  --enable-parser=h264,hevc,aac,ac3,mpegaudio,opus,vorbis,vp8,vp9,av1
  --enable-bsf=aac_adtstoasc,extract_extradata,h264_mp4toannexb,hevc_mp4toannexb,vp9_superframe
  --enable-decoder=aac,vp9
"

# On macOS: the oldest version the app runs on, that of its Electron; and no link to the system's frameworks, which
# configure adds whenever it finds them and the build calls nothing of.
if [ "$(uname -s)" = Darwin ]; then
  FLAGS="$FLAGS
  --extra-cflags=-mmacosx-version-min=13.0
  --extra-ldflags=-mmacosx-version-min=13.0
  --extra-ldflags=-Wl,-dead_strip_dylibs
"
fi

cd "$(dirname "$0")/.."

# Named as the app names it, by Node's process.platform and process.arch.
target=$(node -p 'process.platform + "-" + process.arch')
vendor=vendor/ffmpeg
out="$vendor/$target"
tarball="$vendor/ffmpeg-$VERSION.tar.xz"
build_info=$(printf 'ffmpeg %s\nsha256 %s\n%s\n' "$VERSION" "$SHA256" "$(echo $FLAGS | tr ' ' '\n')")

if [ -x "$out/ffmpeg" ] && [ -f "$out/BUILD.txt" ] && [ "$(cat "$out/BUILD.txt")" = "$build_info" ]; then
  echo "ffmpeg $VERSION for $target is built already, in $out"
  exit 0
fi

mkdir -p "$vendor"

if [ ! -f "$tarball" ]; then
  echo "Downloading ffmpeg $VERSION"
  curl --fail --silent --show-error --location --output "$tarball.part" "https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz"
  mv "$tarball.part" "$tarball"
fi

if [ "$(shasum -a 256 "$tarball" | cut -d ' ' -f 1)" != "$SHA256" ]; then
  echo "$tarball does not have the SHA-256 this script pins; delete it to download it again" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

tar -xJf "$tarball" -C "$work"
source="$work/ffmpeg-$VERSION"

echo "Building ffmpeg $VERSION for $target"
(cd "$source" && ./configure $FLAGS > "$work/configure.log" 2>&1 && make -j"$(getconf _NPROCESSORS_ONLN)" ffmpeg > "$work/make.log" 2>&1) || {
  tail -n 40 "$work/configure.log" "$work/make.log" 2>/dev/null >&2
  exit 1
}

protocols=$("$source/ffmpeg" -hide_banner -protocols | grep '^  ' | sort -u | tr -d ' ' | tr '\n' ' ')

if [ "$protocols" != "file pipe " ]; then
  echo "The build reaches the protocols $protocols, not only file and pipe" >&2
  exit 1
fi

if ! "$source/ffmpeg" -hide_banner -L | grep -q 'GNU Lesser General Public'; then
  echo 'The build is not under the LGPL' >&2
  exit 1
fi

rm -rf "$out"
mkdir -p "$out"
cp "$source/ffmpeg" "$source/COPYING.LGPLv2.1" "$out/"
echo "$build_info" > "$out/BUILD.txt"
echo "Built ffmpeg $VERSION for $target in $out"
