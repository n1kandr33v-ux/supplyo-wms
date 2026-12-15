export type InvoiceParty={name:string;inn:string;kpp?:string;address?:string;bank?:string;bik?:string;account?:string;correspondent?:string};
export type InvoiceParties={seller:InvoiceParty;buyer:InvoiceParty;tax:string};
export type InvoiceProfile={key:string;party:InvoiceParty;tax?:string};
export const emptyParty:InvoiceParty={name:'',inn:''};
export function partyError(p:InvoiceParty,seller=false){
 const label=seller?'получателя':'плательщика';
 if(!p.name.trim())return 'Укажите наименование '+label+'.';
 if(!/^([0-9]{10}|[0-9]{12})$/.test(p.inn))return 'Проверьте ИНН '+label+'.';
 if(p.kpp&&!/^\d{9}$/.test(p.kpp))return 'Проверьте КПП '+label+'.';
 if(seller&&(!p.bank?.trim()||!/^\d{9}$/.test(p.bik||'')||!/^\d{20}$/.test(p.account||'')||!/^\d{20}$/.test(p.correspondent||'')))return 'Заполните банк, БИК, расчётный и корреспондентский счета получателя.';
 return '';
}
