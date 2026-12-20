// The look of the floating surfaces (the bottom pill, its round button and the app bar's card), of the mark on the
// selected destination and of a search field's focused edge. Every value here is for tuning on the phone.

import 'package:flutter/animation.dart';

/// How opaque a floating surface's fill is.
const double kFloatingSurfaceOpacity = 0.92;

/// How strongly a floating surface blurs what is behind it.
const double kFloatingSurfaceBlurSigma = 16;

/// How opaque a floating surface's outline is.
const double kFloatingSurfaceBorderOpacity = 0.5;

/// How wide a floating surface's outline is.
const double kFloatingSurfaceBorderWidth = 1.0;

/// The gap between a floating surface and the sides of the screen.
const double kFloatingSurfaceMargin = 16.0;

/// How strong the grain over a floating surface is: the opacity of noise that runs from black to white.
const double kGrainOpacity = 0.03;

/// How large one grain is, in logical pixels.
const double kGrainSize = 0.75;

/// How many grains wide and high the repeated tile of noise is.
const int kGrainTileSize = 128;

/// The seed of the noise, which gives the same grain on every start.
const int kGrainSeed = 20;

/// How opaque the accent is where the selected destination's fill starts, at its top left.
const double kEmphasisFillOpacityStart = 0.24;

/// How opaque the accent is where that fill ends, at its bottom right.
const double kEmphasisFillOpacityEnd = 0.06;

/// How wide the edge around the selected destination is.
const double kEmphasisEdgeWidth = 1.0;

/// How opaque the accent is where that edge starts, at its top left.
const double kEmphasisEdgeOpacityStart = 0.5;

/// How opaque the text colour is where that edge ends, at its bottom right.
const double kEmphasisEdgeOpacityEnd = 0.1;

/// How long the mark takes to move to a newly selected destination, or to fade on the round button.
const Duration kEmphasisGlideDuration = Duration(milliseconds: 250);

/// How the mark eases into place.
const Curve kEmphasisGlideCurve = Curves.easeOutCubic;

/// How wide a focused search field's edge is.
const double kFocusEdgeWidth = 1.25;

/// How opaque the accent is where that edge starts, at its top left.
const double kFocusEdgeAccentOpacity = 0.6;

/// How opaque the text colour is where that edge ends, at its bottom right.
const double kFocusEdgeNeutralOpacity = 0.12;

/// How long that edge takes to fade in on focus and out on blur.
const Duration kFocusEdgeFadeDuration = Duration(milliseconds: 200);

/// How long the tab bar takes to slide away when selection starts, and back when it ends.
const Duration kTabBarHideDuration = Duration(milliseconds: 220);
