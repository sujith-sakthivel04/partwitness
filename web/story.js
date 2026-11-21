// The scroll story: Capture, Read, Verify, Witness. A sticky scene shows one real specimen changing as the
// step beside it scrolls into view: the worn label, its Rev at the pixels the reader gets, the ringed pair
// and the catalog's answer, then the decision. Only `data-step` changes; the CSS moves opacity and transform.

// The step whose box covers the middle of the viewport. `rects` are bounding boxes, `viewport` the height.
export function stepAt(rects, viewport) {
  const middle = viewport / 2;
  let chosen = 0;
  rects.forEach((rect, index) => { if (rect.top <= middle) chosen = index; });
  return chosen + 1;
}

export function mountStory(scene, steps) {
  const set = step => { if (scene.getAttribute("data-step") !== String(step)) scene.setAttribute("data-step", String(step)); };
  set(1);
  let frame = 0;
  const update = () => {
    frame = 0;
    set(stepAt(steps.map(node => node.getBoundingClientRect()), globalThis.innerHeight));
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
}
