/*
 * Text-only editorial study notes. Public articles are linked, not reproduced.
 * No photos, video, pose sequences or biometric templates are bundled.
 * These are historical observations reported by the named sources, not
 * measurements of a player's typical serve or biomechanical targets.
 */
export const PRO_STYLE_DISCLAIMER =
  "Independent educational commentary on publicly documented playing styles. No player, coach, tour or publisher is affiliated with or endorses this app. No professional reference footage or measurements are bundled, and no similarity score is calculated. Styles change over time; explore ideas rather than copying joint angles or technique.";

export const PRO_STYLE_LIBRARY = Object.freeze([
  Object.freeze({
    id: "nadal",
    name: "Rafael Nadal",
    hand: "Left-handed",
    description: "Left-handed slice and court geometry. In 2016, Nadal's coach described moving his starting position farther from the centre mark on the ad side to create more room for slicing the ball at an angle. Match analysis also documented variations in his targets, rather than a single fixed serving pattern.",
    watchFor: "When studying footage you have permission to use, look at his starting position on the ad side, where the serve lands, and how he prepares for the following shot. A right-hander's court geometry differs.",
    sourceUrl: "https://www.sbs.com.au/news/article/has-nadal-found-another-secret-weapon-in-title-bid/wf2c58cjv",
    sourceLabel: "Reuters via SBS · 3 September 2016",
    referenceStatus: "Reference footage not available",
    sources: Object.freeze([
      Object.freeze({ label: "Reuters interview with Toni Nadal (2016)", url: "https://www.sbs.com.au/news/article/has-nadal-found-another-secret-weapon-in-title-bid/wf2c58cjv" }),
      Object.freeze({ label: "ATP Tour player profile (playing hand)", url: "https://www.atptour.com/en/players/Rafael_Nadal/N409/overview" }),
      Object.freeze({ label: "Brain Game Tennis match analysis (2021)", url: "https://braingametennis.com/rafael-nadal-ad-court-serve-secrets-exposed/" }),
    ]),
  }),
  Object.freeze({
    id: "djokovic",
    name: "Novak Djokovic",
    hand: "Right-handed",
    description: "Placement and variation. In an analysis of 2023 matches against right-handed returners, ATP noted Djokovic's willingness to direct second serves towards the opponent's forehand, including a quicker sliced delivery, rather than always aiming at the backhand.",
    watchFor: "Study how he changes direction across the service box and plans for the return. Compare several first and second serves in context, not a single pose. The app cannot measure the ball's landing location.",
    sourceUrl: "https://www.atptour.com/en/news/djokovic-btn-november-2023",
    sourceLabel: "ATP Tour · 31 October 2023",
    referenceStatus: "Reference footage not available",
    sources: Object.freeze([
      Object.freeze({ label: "ATP Tour analysis of second-serve placement (2023)", url: "https://www.atptour.com/en/news/djokovic-btn-november-2023" }),
      Object.freeze({ label: "ATP Tour player profile (playing hand)", url: "https://www.atptour.com/en/players/djokovic-novak/d643/overview" }),
    ]),
  }),
  Object.freeze({
    id: "sinner",
    name: "Jannik Sinner",
    hand: "Right-handed",
    description: "Preparation and rhythm. ATP documented Sinner's switch in 2023 from keeping his rear foot back to bringing it forward before take-off, along with a simplified racket preparation. In January 2026, he reported further work on the tempo of the opening movement and the position of his toss.",
    watchFor: "Observe when the rear foot comes forward and how the body and racket move during preparation. Look at the rhythm over several serves; treat older and more recent footage as distinct versions of his technique.",
    sourceUrl: "https://www.atptour.com/en/news/sinner-serving-up-success-turin-2023/",
    sourceLabel: "ATP Tour · 16 November 2023",
    referenceStatus: "Reference footage not available",
    sources: Object.freeze([
      Object.freeze({ label: "ATP Tour analysis of changes in stance and preparation (2023)", url: "https://www.atptour.com/en/news/sinner-serving-up-success-turin-2023/" }),
      Object.freeze({ label: "ATP Tour interview with Sinner on his serve changes (2026)", url: "https://www.atptour.com/en/news/sinner-reaction-australian-open-2026-tuesday/" }),
      Object.freeze({ label: "ATP 2026 Media Guide (playing hand)", url: "https://www.atptour.com/-/media/files/media-guide/2026/2026-atp-media-guide-full-updated.pdf#page=80" }),
    ]),
  }),
]);
