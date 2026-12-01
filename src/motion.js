// Shared, quiet motion for every page: the header firms up on scroll, and
// content blocks rise into place as they enter the screen (staggered per row).
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const root = document.documentElement;

const header = document.querySelector(".site-header");
if (header) {
  const onScroll = () => header.classList.toggle("is-scrolled", scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
}

const SELECTOR = [
  ".page-hero .wrap > *", ".section-head", ".section > .wrap > h2", ".info-card", ".timeline li",
  ".flow li", ".why-grid > div", ".why-list li", ".next-card", ".team-grid > *", ".brief-grid > article",
  ".connect-card", ".pd-card", ".pd-hero-inner > *", ".link-panel", ".cta-band", ".closing-inner > *", "[data-reveal]",
].join(",");

export function reveal(scope = document) {
  const items = [...scope.querySelectorAll(SELECTOR)].filter(el => !el.classList.contains("rv"));
  if (reduce || !("IntersectionObserver" in window)) return;
  root.classList.add("motion");
  const observer = new IntersectionObserver(entries => {
    // Stagger the blocks that arrive together, left to right, top to bottom.
    const arriving = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
    arriving.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return ra.top - rb.top || ra.left - rb.left;
    });
    arriving.forEach((el, index) => {
      el.style.setProperty("--rv-delay", `${Math.min(index, 6) * 70}ms`);
      el.classList.add("rv-in");
      observer.unobserve(el);
    });
  }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  for (const el of items) {
    el.classList.add("rv");
    observer.observe(el);
  }
}

reveal();
