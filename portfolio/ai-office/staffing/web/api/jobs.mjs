import {fetchJobs} from '../lib/boards.mjs';
export default async function handler(req,res) {
 res.setHeader('Cache-Control','private, no-store');
 if(req.method!=='GET')return res.status(405).json({error:'Read only'});
 const {provider,board}=req.query;
 try{
  const jobs=await fetchJobs(provider,board);
  return res.status(200).json({jobs});
 }catch(e){return res.status(400).json({error:'Board could not be loaded. Check the provider and slug.'})}
}
