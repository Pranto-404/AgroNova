import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";
import "./pages.css";
import "./theme.css";

// Simple fade-in for cards on the content pages.
const items = document.querySelectorAll(".info-card, .timeline li");
if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: "ease-out" });
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: .15 });
  items.forEach(item => observer.observe(item));
}
