// The chosen sidekick: the LED matrix dither blob, without the drips, with the agent layer on top.
Kick.register(Kick.ditherKit({
  id: 'sidekick', label: 'Sidekick', matrix: true, pixel: 1.3, glow: 0.55, speed: 80,
  pal: [[10, 5, 7], [90, 14, 20], [209, 45, 58], [255, 77, 90], [255, 214, 210]],
  plugin: (kit) => Kick.agentPlugin?.(kit) ?? null,
}));
