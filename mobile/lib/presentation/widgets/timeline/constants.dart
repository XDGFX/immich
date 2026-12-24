import 'dart:ui';

const double kTimelineHeaderExtent = 36.0;
const double kTimelineMonthHeaderGap = 8.0;
const Size kTimelineFixedTileExtent = Size.square(256);
const double kTimelineSpacing = 2.0;
const int kTimelineColumnCount = 3;

const double kScrubberThumbHeight = 80.0;
const Duration kTimelineScrubberFadeInDuration = Duration(milliseconds: 300);
const Duration kTimelineScrubberFadeOutDuration = Duration(milliseconds: 800);

const Size kThumbnailResolution = Size.square(320);

/// How long the timeline must stop moving fast before the rows it landed on load.
const Duration kTimelineSettleDelay = Duration(milliseconds: 100);
