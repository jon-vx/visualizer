// All the modes, in the order they appear in the menu.
// Each mode: { name, init(canvas) once, draw(dt, f) every frame }
//   f = the features object from features.js (f.volume, f.onset, f.chord, ...)
//   colours.pal (from shared.js) = the 4 live chord colours
// To add one: make a file here, import it, add it to the list.
import mandelbrot from './mandelbrot.js';
import ink from './ink.js';
import constellation from './constellation.js';
import space from './space.js';
import breezin from './breezin.js';
import graph from './graph.js';
import ring from './ring.js';

export const MODES = { mandelbrot, ink, constellation, space, breezin, graph, ring };
