import './legal-links.css';
import content from './footer-content.html?raw';

export function LegalLinks() {
 return <footer className="supply-footer" aria-label="Подвал сайта supply"
  onClick={event=>{
   if ((event.target as Element).closest('[data-scroll-top]')) {
    event.preventDefault();
    window.scrollTo({top:0,behavior:'smooth'});
   }
  }}
  dangerouslySetInnerHTML={{__html:content.replace('{{year}}',String(new Date().getFullYear()))}}
 />;
}
