import { browseShop } from "@/server/shop";
import { apiError } from "@/server/http";
export async function GET(request:Request) {
 try {return Response.json(await browseShop(new URL(request.url).searchParams));}
 catch(error){return apiError(error);}
}
