import { EMAIL } from "@/data/contact"

/**
 * The support address as a mailto link. Cloudflare's Email Address
 * Obfuscation rewrites addresses into "[email protected]" and decodes them
 * with a script that only runs on a full page load, so after a page swap they
 * stayed scrambled. The email_off/email_on comments tell Cloudflare to leave
 * this one alone; React can't write comments, so the link goes in as HTML.
 */
export function Email({ className = "", label = EMAIL }: { className?: string; label?: string }) {
  const html = `<!--email_off--><a class="${className}" href="mailto:${EMAIL}">${label}</a><!--email_on-->`
  return <span className="contents" dangerouslySetInnerHTML={{ __html: html }} />
}
